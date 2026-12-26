import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Loading } from '../../components/Loading.tsx';
import { PageHeader } from '../../components/PageHeader.tsx';
import { formatBytes } from '../../lib/format.ts';
import { accountQuery } from '../account/account-api.ts';
import { overviewQuery } from './admin-api.ts';
import { UserList } from './UserList.tsx';

/** The API refuses everyone else. This only avoids asking it in vain. */
export function AdminPage() {
  const { isAdmin } = useSuspenseQuery(accountQuery).data;
  if (!isAdmin) return <PageHeader title="Admin" text="This page is only for administrators." />;
  return (
    <>
      <PageHeader title="Admin" text="Users, their plans, and how much the application is used." />
      <Overview />
      <UserList />
    </>
  );
}

function Overview() {
  const { data, error } = useQuery(overviewQuery);
  if (error) {
    return (
      <div className="mt-8">
        <ErrorNotice error={error} />
      </div>
    );
  }
  if (!data) return <Loading className="mt-8">Loading figures…</Loading>;
  return (
    <dl className="mt-8 grid animate-enter gap-4 sm:grid-cols-2 lg:grid-cols-12">
      <Figure
        className="bg-cobalt text-white lg:col-span-4"
        name="Users"
        value={data.users}
        note={data.newUsers > 0 ? `${data.newUsers.toLocaleString()} joined in the last 7 days` : 'None joined in the last 7 days'}
      />
      <Figure className="bg-sky lg:col-span-4" name="Photos this month" value={data.photosThisMonth} note="Counted when first saved" />
      <Figure
        className="bg-mist sm:col-span-2 lg:col-span-4"
        name="Open batches"
        value={data.openBatches}
        note={`${data.storedFiles.toLocaleString()} ${data.storedFiles === 1 ? 'file' : 'files'} stored, ${formatBytes(data.storedBytes)}`}
      />
    </dl>
  );
}

function Figure({ name, value, note, className }: { name: string; value: number; note: string; className: string }) {
  return (
    <div className={`flex flex-col justify-between gap-8 rounded-panel p-6 sm:p-8 ${className}`}>
      <dt className="font-semibold">{name}</dt>
      <dd>
        <p className="text-figure font-bold tabular-nums">{value.toLocaleString()}</p>
        <p className="mt-3">{note}</p>
      </dd>
    </div>
  );
}
