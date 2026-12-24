import { Link } from 'react-router';

export function HomePage() {
  return (
    <main className="mx-auto max-w-xl px-6 py-16">
      <h1 className="text-4xl font-semibold">Batch ID</h1>
      <p className="mt-4 text-lg text-slate-700">
        Prepare ID and passport photos in batches. Your photos stay private and are deleted automatically.
      </p>
      <div className="mt-8 flex flex-wrap items-center gap-6">
        <Link className="rounded-md bg-blue-700 px-4 py-2 font-medium text-white hover:bg-blue-800" to="/sign-up">
          Create an account
        </Link>
        <Link className="text-blue-700 underline" to="/sign-in">
          Sign in
        </Link>
      </div>
    </main>
  );
}
