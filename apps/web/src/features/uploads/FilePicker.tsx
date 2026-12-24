import { useRef, useState, type DragEvent } from 'react';
import { Button } from '../../components/Button.tsx';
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
      className={`rounded-lg border-2 border-dashed p-8 text-center ${dragging ? 'border-blue-700 bg-blue-50' : 'border-slate-400'}`}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={drop}
    >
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
      <Button onClick={() => input.current?.click()}>Choose photos or ZIP files</Button>
      <p className="mt-2 text-slate-600">or drop them here. JPEG, PNG or WebP.</p>
    </div>
  );
}
