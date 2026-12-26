import { useRef, useState, type DragEvent } from 'react';
import { Button } from '../../components/Button.tsx';
import { CropMarks } from '../../components/CropMarks.tsx';
import { Icon } from '../../components/Icon.tsx';
import { canProcessPhotos } from '../../processing/photo-processor.ts';

interface FilePickerProps {
  onFiles: (files: File[]) => void;
  /** Smaller, for beside other content. */
  compact?: boolean;
}

export function FilePicker({ onFiles, compact = false }: FilePickerProps) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    onFiles([...event.dataTransfer.files]);
  };

  if (!canProcessPhotos()) {
    return (
      <p role="alert" className="rounded-panel bg-butter p-5 font-medium text-pretty">
        This browser is too old to prepare photos. Update it, or use a current version of Chrome, Edge, Firefox or Safari.
      </p>
    );
  }
  return (
    // Room for the crop marks, which stand out a little.
    <div className="p-1.5">
      <div
        className={`relative flex flex-col items-center justify-center p-5 text-center transition-colors duration-200 ${compact ? 'min-h-40 gap-3' : 'min-h-72 gap-5 sm:p-8'} ${dragging ? 'bg-butter' : 'bg-sky'}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(event) => {
          // Moving over something inside the area does not leave it.
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={drop}
      >
        <CropMarks className={dragging ? 'scale-[0.97] text-ink' : 'text-cobalt'} />
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept=".jpg,.jpeg,.png,.webp,.zip"
          aria-label="Photos or ZIP files"
          onChange={(event) => {
            onFiles([...(event.target.files ?? [])]);
            // Lets the same file be chosen again.
            event.target.value = '';
          }}
        />
        <p className={`leading-tight font-bold tracking-tight ${compact ? 'text-xl' : 'text-3xl'}`}>
          {dragging ? (
            'Let go to add them'
          ) : (
            <>
              <span className="pointer-coarse:hidden">Drop photos here</span>
              <span className="hidden pointer-coarse:inline">Add your photos</span>
            </>
          )}
        </p>
        <Button onClick={() => input.current?.click()}>
          <Icon name="upload" />
          Choose photos or ZIP files
        </Button>
        <p>JPEG, PNG or WebP, one by one or in a ZIP file.</p>
        <p className="max-w-sm text-sm text-pretty">Your originals stay on this computer. Only finished photos are saved.</p>
      </div>
    </div>
  );
}
