import { buttonClass } from './Button.tsx';

interface MessagePageProps {
  title: string;
  message: string;
}

export function MessagePage({ title, message }: MessagePageProps) {
  return (
    <main className="page flex min-h-dvh animate-enter flex-col justify-center py-16">
      <h1 className="text-title font-bold">{title}</h1>
      <p className="mt-4 text-lg text-graphite">{message}</p>
      <a className={buttonClass('primary', 'mt-8 self-start')} href="/">
        Go to the home page
      </a>
    </main>
  );
}
