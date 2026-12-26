import type { ReactNode } from 'react';
import { Icon } from '../../components/Icon.tsx';
import type { ChosenFile } from '../workspace/workspace.ts';
import { REJECTION_TEXT } from './rejections.ts';

function Status({ file }: { file: ChosenFile }): ReactNode {
  if (file.status === 'checking') return <span className="animate-working text-graphite">Checking…</span>;
  if (file.reason) return <span className="text-red-800">{REJECTION_TEXT[file.reason]}</span>;
  return (
    <span className="flex animate-pop items-center gap-1.5 text-green-800">
      <Icon name="check" className="size-4" />
      <span>{file.kind === 'archive' ? `${file.added.length} ${file.added.length === 1 ? 'photo' : 'photos'} added` : 'Added'}</span>
    </span>
  );
}

interface FileListProps {
  files: readonly ChosenFile[];
  /** Whether added photos can still be taken out by removing their file. */
  canRemove: boolean;
  onRemove: (key: string) => void;
}

/** What became of each file the user chose. */
export function FileList({ files, canRemove, onRemove }: FileListProps) {
  if (files.length === 0) return null;
  return (
    <ul aria-label="Files" className="border-t border-line">
      {files.map((file) => {
        const action = file.status === 'refused' ? 'Dismiss' : 'Remove';
        return (
          <li key={file.key} className="animate-enter border-b border-line py-2">
            <div className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-1">
              <span className="min-w-0 grow basis-48 font-medium break-all">{file.name}</span>
              <Status file={file} />
              {(canRemove || file.status === 'refused') && (
                <button type="button" className="text-link min-h-11" aria-label={`${action} ${file.name}`} onClick={() => onRemove(file.key)}>
                  {action}
                </button>
              )}
            </div>
            {file.rejected.length > 0 && (
              <details className="disclosure">
                <summary className="text-red-800">
                  {file.rejected.length} {file.rejected.length === 1 ? 'file' : 'files'} in this ZIP not added
                </summary>
                <ul className="space-y-1 pb-4 text-sm">
                  {file.rejected.map(({ name, reason }, index) => (
                    <li key={index} className="break-all">
                      {name}: {REJECTION_TEXT[reason]}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}
