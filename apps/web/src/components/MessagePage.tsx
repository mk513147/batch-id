interface MessagePageProps {
  title: string;
  message: string;
}

export function MessagePage({ title, message }: MessagePageProps) {
  return (
    <main className="mx-auto max-w-xl p-6">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="mt-2 text-slate-600">{message}</p>
      <a className="mt-4 inline-block text-blue-700 underline" href="/">
        Go to the home page
      </a>
    </main>
  );
}
