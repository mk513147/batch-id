import { useRef, useState, type DragEvent } from 'react';
import { Button } from '../../components/Button.tsx';
import { CropMarks } from '../../components/CropMarks.tsx';
import { Icon } from '../../components/Icon.tsx';
import { ACCEPTED_FILES } from './check-file.ts';

export function FilePicker({ onFiles }: { onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    onFiles([...event.dataTransfer.files]);
  };

  return (
    <div
      className={`relative m-1.5 flex min-h-72 flex-col items-center justify-center gap-5 p-5 text-center sm:p-8 transition-colors duration-200 ${dragging ? 'bg-butter' : 'bg-sky'}`}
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
        accept={ACCEPTED_FILES}
        aria-label="Photos or ZIP files"
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])]);
          // Lets the same file be chosen again.
          event.target.value = '';
        }}
      />
      <p className="text-3xl leading-tight font-bold tracking-tight">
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
    </div>
  );
}
