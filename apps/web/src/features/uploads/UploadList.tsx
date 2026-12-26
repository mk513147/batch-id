import type { Upload } from '@batch-id/contracts';
import type { ReactNode } from 'react';
import { Icon } from '../../components/Icon.tsx';
import { Meter } from '../../components/Meter.tsx';
import { REJECTION_TEXT } from './rejections.ts';
import type { QueueItem } from './upload-queue.ts';

interface RowProps {
  name: string;
  children: ReactNode;
}

function Row({ name, children }: RowProps) {
  return (
    <li className="flex min-h-14 animate-enter flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-2">
      <span className="min-w-0 grow basis-48 font-medium break-all">{name}</span>
      {children}
    </li>
  );
}

function RowButton({ action, name, onClick }: { action: string; name: string; onClick: () => void }) {
  return (
    <button type="button" className="text-link min-h-11" aria-label={`${action} ${name}`} onClick={onClick}>
      {action}
    </button>
  );
}

const Refused = ({ children }: { children: ReactNode }) => <span className="text-red-800">{children}</span>;

function QueueRow({ item, onRetry, onCancel }: { item: QueueItem; onRetry: () => void; onCancel: () => void }) {
  if (item.rejection) {
    return (
      <Row name={item.name}>
        <Refused>{REJECTION_TEXT[item.rejection]}</Refused>
        <RowButton action="Dismiss" name={item.name} onClick={onCancel} />
      </Row>
    );
  }
  if (item.status === 'failed') {
    return (
      <Row name={item.name}>
        <Refused>{item.error}</Refused>
        <RowButton action="Retry" name={item.name} onClick={onRetry} />
        <RowButton action="Remove" name={item.name} onClick={onCancel} />
      </Row>
    );
  }
  return (
    <Row name={item.name}>
      {item.status === 'waiting' ? (
        <span className="text-graphite">Waiting</span>
      ) : item.progress === 1 ? (
        <span className="text-graphite">Checking…</span>
      ) : (
        <>
          <Meter label={`Uploading ${item.name}`} value={item.progress} max={1} className="w-32" />
          <span className="w-10 text-right tabular-nums">{Math.floor(item.progress * 100)}%</span>
        </>
      )}
      <RowButton action="Cancel" name={item.name} onClick={onCancel} />
    </Row>
  );
}

function UploadRow({ upload, onRemove }: { upload: Upload; onRemove: () => void }) {
  const { status, kind, acceptedCount, rejectedFiles, rejection } = upload;
  return (
    <>
      <Row name={upload.name}>
        {status === 'accepted' && (
          <span className="flex animate-pop items-center gap-1.5 text-green-800">
            <Icon name="check" className="size-4" />
            <span>{kind === 'photo' ? 'Uploaded' : `${acceptedCount} ${acceptedCount === 1 ? 'photo' : 'photos'} added`}</span>
          </span>
        )}
        {status === 'extracting' && <span role="status">Opening ZIP file…</span>}
        {rejection && <Refused>{REJECTION_TEXT[rejection]}</Refused>}
        {status === 'uploading' && (
          <>
            <Refused>Interrupted. Remove it and add the file again.</Refused>
            <RowButton action="Remove" name={upload.name} onClick={onRemove} />
          </>
        )}
      </Row>
      {rejectedFiles.length > 0 && (
        <li className="border-b border-line">
          <details className="disclosure">
            <summary className="text-red-800">
              {rejectedFiles.length} {rejectedFiles.length === 1 ? 'file' : 'files'} in this ZIP not added
            </summary>
            <ul className="space-y-1 pb-4 text-sm">
              {rejectedFiles.map((file, index) => (
                <li key={index} className="break-all">
                  {file.name}: {REJECTION_TEXT[file.reason]}
                </li>
              ))}
            </ul>
          </details>
        </li>
      )}
    </>
  );
}

interface UploadListProps {
  items: readonly QueueItem[];
  uploads: Upload[];
  onRetry: (key: string) => void;
  onCancel: (key: string) => void;
  /** Releases an upload left unfinished by a closed or reloaded page. */
  onRemove: (key: string) => void;
}

export function UploadList({ items, uploads, onRetry, onCancel, onRemove }: UploadListProps) {
  const queued = new Set(items.map((item) => item.key));
  const recorded = uploads.filter((upload) => !queued.has(upload.key));
  if (items.length + recorded.length === 0) return null;
  return (
    <ul aria-label="Files" className="border-t border-line">
      {recorded.map((upload) => (
        <UploadRow key={upload.key} upload={upload} onRemove={() => onRemove(upload.key)} />
      ))}
      {items.map((item) => (
        <QueueRow key={item.key} item={item} onRetry={() => onRetry(item.key)} onCancel={() => onCancel(item.key)} />
      ))}
    </ul>
  );
}
