import {
  backgroundsLeft,
  cropEditSchema,
  photosLeft,
  type Account,
  type Batch,
  type Crop,
  type Photo,
  type Preset,
} from '@batch-id/contracts';
import { ApiClientError, errorMessage, type ClientErrorCode } from '../../lib/api-client.ts';
import { BackgroundError, faceIn, isClear, type BackgroundRemover } from '../../processing/background-remover.ts';
import { crc32 } from '../../processing/crc32.ts';
import { PhotoError } from '../../processing/photo-file.ts';
import type { PhotoProcessor } from '../../processing/photo-processor.ts';
import { applyCrop } from './apply-crop.ts';
import { FileError, openFile, sha256, type FileProblem, type OpenedFile, type OpenedPhoto } from './open-file.ts';
import { backgroundOf, colourOf, currentCutout, formatOf, isSameCrop, planSave, viewPhotos, type Cutout, type LocalPhoto, type LocalWork, type PhotoFailure, type SaveChoices } from './photo-view.ts';
import type { FinishedFile } from './save-api.ts';

/** The processor limits how many photos are decoded at once. This keeps it supplied while others are sent. */
const MAX_PARALLEL = 4;
/** Waits before each automatic retry. After the last one, the user decides. */
const RETRY_DELAYS_MS = [2_000, 10_000];
const TRANSIENT = new Set<ClientErrorCode>(['NETWORK', 'SERVICE_UNAVAILABLE', 'RATE_LIMITED', 'UNAUTHENTICATED', 'INTERNAL_ERROR']);
/** Something is wrong with one photo. Any other error would repeat for all of them. */
const ONE_PHOTO = new Set<ClientErrorCode>(['INVALID_PHOTO', 'VALIDATION_FAILED']);

/** What became of a file the user chose. */
export interface ChosenFile {
  key: string;
  name: string;
  status: 'checking' | 'added' | 'refused';
  kind?: OpenedFile['kind'];
  /** Fingerprints of the photos added from it. */
  added: string[];
  reason?: FileProblem;
  /** Files inside a ZIP that were left out. */
  rejected: OpenedFile['rejected'];
}

/** Work that covers the whole page until it ends. */
export interface Task {
  phase: 'preparing' | 'saving';
  done: number;
  total: number;
  startedAt: number;
}

export interface WorkspaceState extends LocalWork {
  files: readonly ChosenFile[];
  task: Task | null;
  /** Why the last task stopped early. */
  problem: string | null;
  /** Whether the background remover could not be loaded. */
  backgroundStopped: boolean;
  /** Share of the large model downloaded, while it is. */
  download: number | null;
}

export interface WorkspaceDependencies {
  processor: Pick<PhotoProcessor, 'load' | 'analyse' | 'view' | 'render' | 'stop'>;
  remover: Pick<BackgroundRemover, 'cut' | 'stop' | 'onProgress'>;
  /** The batch and account as last loaded. */
  getBatch: () => Batch;
  getAccount: () => Account;
  updateBatch: (change: (batch: Batch) => Batch) => Promise<void>;
  setSize: (presetId: string) => Promise<Batch>;
  send: (fingerprint: string, photo: FinishedFile, signal: AbortSignal) => Promise<Photo>;
  removeFinished: (photoId: string) => Promise<Photo>;
  /** Loads the account again, which also renews the session. */
  refreshAccount: () => Promise<unknown>;
  /** Loads the batch again, because it may have changed in another tab. */
  refreshBatch: () => Promise<unknown>;
}

const EMPTY: WorkspaceState = { photos: [], order: [], preset: null, background: undefined, files: [], task: null, problem: null, backgroundStopped: false, download: null };
const NO_CUTOUT = { cutout: null, cutoutFailed: false };

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

const withPhoto = (batch: Batch, photo: Photo): Batch => {
  const known = batch.photos.some((existing) => existing.id === photo.id);
  return { ...batch, photos: known ? batch.photos.map((existing) => (existing.id === photo.id ? photo : existing)) : [...batch.photos, photo] };
};

/**
 * The photos of one batch that are being worked on. Originals and crops exist only here, in the memory of
 * this tab, until finished photos are saved. A small store, so React can subscribe to it.
 */
export class Workspace {
  private state = EMPTY;
  private readonly listeners = new Set<() => void>();
  private readonly deps: WorkspaceDependencies;
  /** Ends when the workspace is cleared. */
  private life = new AbortController();
  private running: AbortController | null = null;
  private adding = Promise.resolve();
  private draft = false;
  /** The life in which backgrounds are being removed. */
  private cutting: AbortSignal | null = null;
  private readonly pending = new Map<string, { crop: Crop; improved: boolean; cutout: Promise<Cutout> }>();
  /** What the background remover needs of photos it has not come to yet. */
  private readonly views = new Map<string, { crop: Crop; view: Promise<Blob> }>();

  constructor(deps: WorkspaceDependencies) {
    this.deps = deps;
    deps.remover.onProgress = (share) => this.update({ download: share < 1 ? share : null });
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly getState = () => this.state;

  /** Whether the editor shows changes that are not part of the photo yet. */
  hasDraft = () => this.draft;
  setDraft(draft: boolean) {
    this.draft = draft;
  }

  /** Forgets everything and stops all work. The workspace can be used again. */
  clear() {
    this.life.abort();
    this.life = new AbortController();
    this.running?.abort();
    this.running = null;
    this.adding = Promise.resolve();
    this.draft = false;
    this.pending.clear();
    this.views.clear();
    this.deps.processor.stop();
    this.deps.remover.stop();
    for (const photo of this.state.photos) release(photo);
    this.update(EMPTY);
  }

  /** Stops the current task. What is done stays done. */
  cancel() {
    this.running?.abort();
  }

  /** Checks chosen files one after the other and adds their photos. */
  add(files: File[]): Promise<void> {
    const { signal } = this.life;
    const chosen = files.map((file) => ({ file, key: crypto.randomUUID() }));
    this.update({
      files: [
        ...this.state.files,
        ...chosen.map(({ file, key }): ChosenFile => ({ key, name: file.name, status: 'checking', added: [], rejected: [] })),
      ],
    });
    this.adding = this.adding.then(async () => {
      for (const { file, key } of chosen) {
        // Dismissed while it was waiting.
        if (!this.state.files.some((existing) => existing.key === key)) continue;
        const result = await this.open(file);
        if (signal.aborted) return;
        if (!this.state.files.some((existing) => existing.key === key)) continue;
        this.accept(key, result);
      }
    });
    return this.adding;
  }

  private async open(file: File): Promise<OpenedFile | FileProblem> {
    try {
      return await openFile(file, this.deps.getAccount().plan);
    } catch (error) {
      if (error instanceof FileError) return error.reason;
      throw error;
    }
  }

  private accept(key: string, opened: OpenedFile | FileProblem) {
    const refuse = (reason: FileProblem, rejected: OpenedFile['rejected'] = []) =>
      this.patchFile(key, { status: 'refused', reason, rejected });
    if (typeof opened === 'string') return refuse(opened);

    const batch = this.deps.getBatch();
    const stored = new Set(batch.photos.map((photo) => photo.fingerprint));
    const usable = new Map(this.state.photos.filter((photo) => !photo.failure).map((photo) => [photo.fingerprint, photo]));
    const added = new Map<string, OpenedPhoto>();
    const rejected = [...opened.rejected];
    for (const photo of opened.photos) {
      if (usable.has(photo.fingerprint) || added.has(photo.fingerprint)) rejected.push({ name: photo.name, reason: 'duplicate' });
      else added.set(photo.fingerprint, photo);
    }
    if (opened.kind === 'photo' && added.size === 0) return refuse('duplicate');
    if (added.size === 0) return refuse('no_photos', rejected);

    // Photos the server knows have been counted already. Saving them again is free.
    const isNew = (fingerprint: string) => !stored.has(fingerprint);
    const surplus = [...added.keys()].filter(isNew).length;
    const waiting = [...usable.values()].filter((photo) => !photo.skipped && isNew(photo.fingerprint)).length;
    const account = this.deps.getAccount();
    if (surplus > 0) {
      if (surplus > account.plan.maxImagesPerBatch - stored.size - waiting) return refuse('batch_limit');
      if (surplus > photosLeft(account) - waiting) return refuse('period_limit');
    }

    // From now on it is fixed. Otherwise saving a photo with its own background could change that of the others.
    const ofBatch = this.background();
    const fresh = [...added.values()].map(
      (photo): LocalPhoto => {
        const saved = batch.photos.find((existing) => existing.fingerprint === photo.fingerprint && existing.output);
        return {
          ...photo,
          ...NO_CUTOUT,
          prepared: null,
          failure: null,
          reviewed: false,
          skipped: false,
          saveFailed: false,
          // As it was saved, like the crop.
          background: saved && (saved.background?.colour ?? null) !== ofBatch ? (saved.background?.colour ?? null) : undefined,
          improved: saved?.background?.improved ?? false,
        };
      },
    );
    this.update({
      background: ofBatch,
      photos: [...this.state.photos.filter((photo) => !added.has(photo.fingerprint)), ...fresh],
      order: [...new Set([...this.state.order, ...stored, ...added.keys()])],
    });
    this.shareAllowance();
    this.patchFile(key, { status: 'added', kind: opened.kind, added: [...added.keys()], rejected });
  }

  /** Takes a file off the list, with its photos if nothing has been done with them yet. */
  removeFile(key: string) {
    const file = this.state.files.find((existing) => existing.key === key);
    const unwanted = new Set(file?.added);
    this.update({
      files: this.state.files.filter((existing) => existing.key !== key),
      photos: this.state.photos.filter((photo) => !unwanted.has(photo.fingerprint) || photo.prepared || photo.failure),
    });
  }

  /** Finds the faces and proposes crops for all photos that have none in this size. */
  async prepare(preset: Preset): Promise<void> {
    if (this.running) return;
    if (this.preset()?.id !== preset.id) {
      for (const photo of this.state.photos) release(photo);
      const forgotten = { prepared: null, failure: null, reviewed: false, saveFailed: false, ...NO_CUTOUT };
      this.views.clear();
      this.update({ photos: this.state.photos.map((photo) => ({ ...photo, ...forgotten })) });
    }
    this.update({ preset });
    const isWaiting = (photo: LocalPhoto) => !photo.prepared && !photo.failure;
    const waiting = this.state.photos.filter(isWaiting);
    await this.run('preparing', waiting, (signal) => this.deps.processor.load(signal), async (photo, signal) => {
      try {
        const file = await photo.read();
        const withView = !photo.skipped && colourOf(photo, this.background()) !== null;
        const { crop: autoCrop, preview, view, flags, face, ...size } = await this.analyse(file, preset, withView, signal);
        const saved = this.savedCrop(photo.fingerprint, preset);
        if (signal.aborted) return;
        if (view) this.views.set(photo.fingerprint, { crop: autoCrop, view: Promise.resolve(view) });
        this.patchPhoto(photo.fingerprint, {
          prepared: {
            size: { width: size.width, height: size.height },
            autoCrop,
            crop: saved ?? autoCrop,
            flags: flags.filter((flag) => flag !== 'low_resolution'),
            face,
            preview: URL.createObjectURL(preview),
          },
          reviewed: saved !== null,
        });
      } catch (error) {
        if (signal.aborted) return;
        this.patchPhoto(photo.fingerprint, { failure: failureOf(error) });
      }
    });
    void this.removeBackgrounds();
  }

  private background = () => backgroundOf(this.deps.getBatch(), this.state);

  /** Gives the batch this background, or with null the original ones. Photos with their own keep it, unless `forAll`. */
  setBackground(colour: string | null, forAll = false) {
    const isNew = this.background() === null;
    this.update({
      background: colour,
      backgroundStopped: false,
      photos: this.state.photos.map((photo) =>
        forAll || (isNew && photo.background === null) ? { ...photo, background: undefined, saveFailed: false } : photo,
      ),
    });
    this.shareAllowance();
    void this.removeBackgrounds();
  }

  /** Whether a new background for this photo has been counted before, so it is free. */
  private isCounted = (fingerprint: string) =>
    this.deps.getBatch().photos.some((photo) => photo.fingerprint === fingerprint && photo.background !== null);

  /** Photos that will be counted for their new background when they are saved. */
  private planned(): LocalPhoto[] {
    const ofBatch = this.background();
    return this.state.photos.filter(
      (photo) => colourOf(photo, ofBatch) !== null && !photo.skipped && !photo.failure && !this.isCounted(photo.fingerprint),
    );
  }

  /** How many more photos of this batch can get a new background. */
  backgroundsLeft = (): number => backgroundsLeft(this.deps.getAccount()) - this.planned().length;

  /** Whether this photo can have a new background within the monthly limit. */
  canReplaceBackground(fingerprint: string): boolean {
    return this.isCounted(fingerprint) || this.backgroundsLeft() > 0 || this.planned().some((photo) => photo.fingerprint === fingerprint);
  }

  /** With a monthly limit, photos the user picked and then the first ones get a new background. The others keep theirs. */
  private shareAllowance() {
    const surplus = -this.backgroundsLeft();
    if (!(surplus > 0)) return;
    const planned = this.planned();
    const lastFirst = [
      ...planned.filter((photo) => photo.background === undefined).toReversed(),
      ...planned.filter((photo) => photo.background !== undefined).toReversed(),
    ];
    const without = new Set(lastFirst.slice(0, surplus).map((photo) => photo.fingerprint));
    this.update({ photos: this.state.photos.map((photo) => (without.has(photo.fingerprint) ? { ...photo, background: null } : photo)) });
  }

  /** Gives one photo its own background, or with null its original one. */
  setPhotoBackground(fingerprint: string, colour: string | null) {
    if (colour !== null && !this.canReplaceBackground(fingerprint)) return;
    if (colour !== null && colour !== this.background() && !this.deps.getAccount().plan.singleBackgrounds) return;
    // The background of the batch is not a choice of its own, so the photo follows when the batch changes.
    this.patchPhoto(fingerprint, { background: colour === this.background() ? undefined : colour, saveFailed: false });
    void this.removeBackgrounds();
  }

  /** Cuts these photos out again, with the large model or, to go back, with the small one. */
  improve(fingerprints: string[], improved = true) {
    const chosen = new Set(fingerprints);
    this.update({
      backgroundStopped: false,
      photos: this.state.photos.map((photo) =>
        chosen.has(photo.fingerprint) ? { ...photo, improved, cutoutFailed: false, saveFailed: false } : photo,
      ),
    });
    void this.removeBackgrounds();
  }

  /** Goes through all photos that need a cutout, while the user does something else. */
  async removeBackgrounds(): Promise<void> {
    const { signal } = this.life;
    if (this.cutting === signal) return;
    this.cutting = signal;
    this.update({ backgroundStopped: false });
    const needsCutout = (photo: LocalPhoto) =>
      photo.prepared && colourOf(photo, this.background()) !== null && !photo.skipped && !photo.cutoutFailed && !currentCutout(photo);
    try {
      while (!signal.aborted) {
        const waiting = this.state.photos.filter(needsCutout);
        // The user is waiting for those they asked for.
        const photo = waiting.find(({ improved }) => improved) ?? waiting[0];
        if (!photo) break;
        try {
          const cutout = this.cutoutOf(photo.fingerprint);
          // One ahead, so that the background remover never waits. More would only take memory.
          const next = waiting.find((other) => other !== photo && other.improved) ?? waiting.find((other) => other !== photo);
          if (next) this.viewOf(next).catch(() => undefined);
          await cutout;
        } catch (error) {
          if (signal.aborted) return;
          if (error instanceof BackgroundError && error.reason === 'unavailable') {
            this.update({ backgroundStopped: true, download: null });
            return;
          }
          this.patchPhoto(photo.fingerprint, { cutoutFailed: true, reviewed: false });
        }
      }
    } finally {
      if (this.cutting === signal) this.cutting = null;
    }
  }

  /** The cutout for the current crop of a photo. Makes it if necessary, but never twice at the same time. */
  private cutoutOf(fingerprint: string): Promise<Cutout> {
    const photo = this.photo(fingerprint)!;
    const current = currentCutout(photo);
    if (current) return Promise.resolve(current);
    const { improved } = photo;
    const { crop } = photo.prepared!;
    const running = this.pending.get(fingerprint);
    if (running && running.improved === improved && isSameCrop(running.crop, crop)) return running.cutout;
    const entry = { crop, improved, cutout: this.makeCutout(photo) };
    this.pending.set(fingerprint, entry);
    const forget = () => {
      if (this.pending.get(fingerprint) === entry) this.pending.delete(fingerprint);
    };
    entry.cutout.then(forget, forget);
    return entry.cutout;
  }

  /** The current crop as the background remover takes it. */
  private viewOf(photo: LocalPhoto): Promise<Blob> {
    const { crop } = photo.prepared!;
    const known = this.views.get(photo.fingerprint);
    if (known && isSameCrop(known.crop, crop)) return known.view;
    const { signal } = this.life;
    const view = (async () => this.deps.processor.view(await photo.read(), crop, signal))();
    this.views.set(photo.fingerprint, { crop, view });
    return view;
  }

  private async makeCutout(photo: LocalPhoto): Promise<Cutout> {
    const { signal } = this.life;
    const { fingerprint, improved } = photo;
    const { crop, face } = photo.prepared!;
    const model = improved ? 'large' : 'small';
    const view = this.viewOf(photo);
    // Used only once. After a problem, it is made again.
    this.views.delete(fingerprint);
    const input = await view;
    signal.throwIfAborted();
    const { mask, preview, faceKept } = await this.deps.remover.cut({ model, photo: input, face: face && faceIn(crop, face) });
    signal.throwIfAborted();
    const cutout: Cutout = { crop, improved, mask, preview: URL.createObjectURL(preview), clear: isClear(faceKept) };
    const now = this.photo(fingerprint);
    if (now?.prepared && currentCutout({ ...now, cutout })) {
      if (now.cutout) URL.revokeObjectURL(now.cutout.preview);
      const view = viewPhotos(this.deps.getBatch(), this.state).find((existing) => existing.fingerprint === fingerprint);
      // Checked before there was a cutout to check. A saved photo was accepted as it is.
      this.patchPhoto(fingerprint, { cutout, cutoutFailed: false, ...(!cutout.clear && !view?.saved && { reviewed: false }) });
    } else {
      // The crop has changed meanwhile, or the photo is gone.
      URL.revokeObjectURL(cutout.preview);
    }
    return cutout;
  }

  /** The size of the photos shown, which the server may not know yet. */
  private preset = () => this.state.preset ?? this.deps.getBatch().preset;

  /** What the user had chosen when this photo was saved earlier. */
  private savedCrop(fingerprint: string, preset: Preset): Crop | null {
    const batch = this.deps.getBatch();
    const photo = batch.photos.find((existing) => existing.fingerprint === fingerprint);
    return photo && photo.output && batch.preset?.id === preset.id ? photo.crop : null;
  }

  private async analyse(file: Blob, preset: Preset, withView: boolean, signal: AbortSignal) {
    try {
      return await this.deps.processor.analyse(file, preset, { withView, signal });
    } catch (error) {
      // Not the photo's fault, such as too little memory for a moment.
      if (error instanceof PhotoError && error.reason === 'failed') return this.deps.processor.analyse(file, preset, { withView, signal });
      throw error;
    }
  }

  /** Makes the finished photos and sends them, a few at a time. */
  async save(choices: SaveChoices): Promise<void> {
    const preset = this.preset();
    if (this.running || !preset) return;
    const wanted = new Set(planSave(viewPhotos(this.deps.getBatch(), this.state), choices).toSave.map((photo) => photo.fingerprint));
    const photos = this.state.photos.filter((photo) => wanted.has(photo.fingerprint));
    const setSize = async (signal: AbortSignal) => {
      if (this.deps.getBatch().preset?.id === preset.id) return;
      const batch = await this.withRetries(() => this.deps.setSize(preset.id), signal);
      await this.deps.updateBatch(() => batch);
    };
    const completed = await this.run('saving', photos, setSize, async (photo, signal) => {
      const { crop, size, flags } = photo.prepared!;
      this.patchPhoto(photo.fingerprint, { saveFailed: false });
      try {
        const { width, height, dpi } = preset;
        const current = () => viewPhotos(this.deps.getBatch(), this.state).find((existing) => existing.fingerprint === photo.fingerprint);
        const background = current()?.background ?? null;
        const format = formatOf({ background }, choices.format);
        const output = {
          width,
          height,
          dpi,
          format,
          ...(background && { background: { mask: (await this.cutoutOf(photo.fingerprint)).mask, colour: background.colour } }),
        };
        const file = await this.deps.processor.render(await photo.read(), crop, output, signal);
        const content = new Uint8Array<ArrayBuffer>(await file.arrayBuffer());
        const finished: FinishedFile = {
          file,
          sha256: await sha256(content),
          details: {
            name: photo.name,
            presetId: preset.id,
            format,
            crc32: crc32(content),
            size,
            crop: cropEditSchema.parse(crop),
            flags: current()?.flags ?? flags,
            background,
          },
        };
        const saved = await this.withRetries(() => this.deps.send(photo.fingerprint, finished, signal), signal);
        // Also after cancelling, because the server has it now.
        await this.deps.updateBatch((batch) => withPhoto(batch, saved));
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof ApiClientError && !ONE_PHOTO.has(error.code)) throw error;
        if (error instanceof BackgroundError && error.reason === 'unavailable') throw error;
        this.patchPhoto(photo.fingerprint, { saveFailed: true });
      }
    });
    await this.deps.refreshAccount().catch(() => undefined);
    // The server may have more, or another state, than what was heard back.
    if (!completed) await this.deps.refreshBatch().catch(() => undefined);
  }

  /** Runs one task at a time. An error in `start` or `work` ends it and is shown. Returns false if it ended early. */
  private async run(
    phase: Task['phase'],
    photos: LocalPhoto[],
    start: (signal: AbortSignal) => Promise<unknown>,
    work: (photo: LocalPhoto, signal: AbortSignal) => Promise<void>,
  ): Promise<boolean> {
    if (photos.length === 0) return true;
    const controller = new AbortController();
    const { signal } = controller;
    this.running = controller;
    this.update({ task: { phase, done: 0, total: photos.length, startedAt: Date.now() }, problem: null });
    const queue = [...photos];
    let problem: string | null = null;
    const workThrough = async () => {
      for (let photo; !signal.aborted && (photo = queue.shift()); ) {
        await work(photo, signal);
        if (this.state.task && !signal.aborted) this.update({ task: { ...this.state.task, done: this.state.task.done + 1 } });
      }
    };
    try {
      await start(signal);
      await Promise.all(Array.from({ length: MAX_PARALLEL }, workThrough));
    } catch (error) {
      if (!signal.aborted) {
        problem =
          error instanceof PhotoError
            ? 'The face finder could not be started. Check your connection and try again.'
            : error instanceof BackgroundError
              ? 'The background remover could not be started. Check your connection and try again.'
              : errorMessage(error);
      }
      controller.abort();
    }
    // Otherwise the workspace has been cleared.
    if (this.running === controller) {
      this.running = null;
      this.update({ task: null, problem });
    }
    return !signal.aborted;
  }

  private async withRetries<T>(request: () => Promise<T>, signal: AbortSignal): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await request();
      } catch (error) {
        const delay = RETRY_DELAYS_MS[attempt];
        const transient = error instanceof ApiClientError && TRANSIENT.has(error.code);
        if (signal.aborted || !transient || delay === undefined) throw error;
        await pause(delay, signal);
        signal.throwIfAborted();
        // If this fails too, the next attempt reports why.
        await this.deps.refreshAccount().catch(() => undefined);
        signal.throwIfAborted();
      }
    }
  }

  /** Uses this crop for the finished photo. */
  setCrop(fingerprint: string, crop: Crop) {
    this.draft = false;
    this.changePrepared(fingerprint, (prepared) => ({ ...prepared, crop }), { reviewed: true });
  }

  resetCrop(fingerprint: string): Crop | undefined {
    this.draft = false;
    this.changePrepared(fingerprint, (prepared) => ({ ...prepared, crop: prepared.autoCrop }));
    return this.photo(fingerprint)?.prepared?.crop;
  }

  /** Looks for the face again, only inside this crop. Returns the new automatic crop. */
  async findFaceIn(fingerprint: string, area: Crop): Promise<Crop | undefined> {
    const photo = this.photo(fingerprint);
    const preset = this.preset();
    if (!photo?.prepared || !preset) return undefined;
    const { signal } = this.life;
    const { crop, flags, face } = await this.deps.processor.analyse(await photo.read(), preset, { area, signal });
    this.draft = false;
    const found = { crop, autoCrop: crop, face, flags: flags.filter((flag) => flag !== 'low_resolution') };
    this.changePrepared(fingerprint, (prepared) => ({ ...prepared, ...found }), { reviewed: false });
    return crop;
  }

  /** Gives every other photo with a face the framing of this one. */
  applyToAll(fingerprint: string) {
    const source = this.photo(fingerprint)?.prepared;
    if (!source?.face) return;
    const from = { ...source, ...source.face };
    this.update({
      photos: this.state.photos.map((photo) => {
        const { prepared } = photo;
        if (photo.fingerprint === fingerprint || !prepared?.face) return photo;
        const crop = applyCrop(from, { ...prepared, ...prepared.face });
        return { ...photo, saveFailed: false, cutoutFailed: false, prepared: { ...prepared, crop } };
      }),
    });
    void this.removeBackgrounds();
  }

  /** Leaves a photo out, and takes its finished version out of the batch. */
  async skip(fingerprint: string) {
    const stored = this.deps.getBatch().photos.find((photo) => photo.fingerprint === fingerprint);
    if (stored?.output) {
      const removed = await this.deps.removeFinished(stored.id);
      await this.deps.updateBatch((batch) => withPhoto(batch, removed));
    }
    this.draft = false;
    this.patchPhoto(fingerprint, { skipped: true });
  }

  bringBack(fingerprint: string) {
    this.patchPhoto(fingerprint, { skipped: false });
    // Its place in the monthly allowance may have been taken.
    this.shareAllowance();
    void this.removeBackgrounds();
  }

  private photo = (fingerprint: string) => this.state.photos.find((photo) => photo.fingerprint === fingerprint);

  private changePrepared(
    fingerprint: string,
    change: (prepared: NonNullable<LocalPhoto['prepared']>) => NonNullable<LocalPhoto['prepared']>,
    others: Partial<LocalPhoto> = {},
  ) {
    const prepared = this.photo(fingerprint)?.prepared;
    if (!prepared) return;
    const changed = change(prepared);
    const moved = !isSameCrop(changed.crop, prepared.crop);
    this.patchPhoto(fingerprint, { ...others, saveFailed: false, prepared: changed, ...(moved && { cutoutFailed: false }) });
    void this.removeBackgrounds();
  }

  private patchPhoto(fingerprint: string, change: Partial<LocalPhoto>) {
    this.update({ photos: this.state.photos.map((photo) => (photo.fingerprint === fingerprint ? { ...photo, ...change } : photo)) });
  }

  private patchFile(key: string, change: Partial<ChosenFile>) {
    this.update({ files: this.state.files.map((file) => (file.key === key ? { ...file, ...change } : file)) });
  }

  private update(change: Partial<WorkspaceState>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }
}

/** Frees the memory of the previews. */
function release({ prepared, cutout }: LocalPhoto) {
  if (cutout) URL.revokeObjectURL(cutout.preview);
  if (prepared) URL.revokeObjectURL(prepared.preview);
}

function failureOf(error: unknown): PhotoFailure {
  if (!(error instanceof PhotoError)) return 'gone';
  return error.reason === 'unreadable' ? 'damaged' : error.reason;
}

