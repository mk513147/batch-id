import { Link } from 'react-router';
import { buttonClass } from '../../components/Button.tsx';
import { Icon } from '../../components/Icon.tsx';
import { Logo } from '../../components/Logo.tsx';
import { Portraits, useAlignment } from '../../components/Portraits.tsx';

const STEPS = [
  { title: 'Add', text: 'Drop in single photos or a ZIP file. JPEG, PNG and WebP all work.', colour: 'bg-sky' },
  {
    title: 'Check',
    text: 'Every face is found, straightened and cropped for you. The background can turn white too. Photos that need a second look are marked, with the reason.',
    colour: 'bg-butter',
  },
  { title: 'Download', text: 'Get each photo at the exact size you chose, one by one or all together as a ZIP file.', colour: 'bg-blush' },
];

export function HomePage() {
  const [aligned, setAligned] = useAlignment();
  return (
    <>
      <header className="page flex items-center justify-between py-4">
        <Logo to="/" />
        <Link className={buttonClass('quiet')} to="/sign-in">
          Sign in
        </Link>
      </header>
      <main>
        <section className="page grid animate-enter gap-x-6 gap-y-8 pt-10 pb-12 md:pt-16 lg:grid-cols-12 lg:items-end">
          <h1 className="text-[clamp(2.75rem,1.2rem+6.2vw,6rem)] leading-[0.95] font-bold tracking-[-0.045em] lg:col-span-8">
            Every face on the same line.
          </h1>
          <div className="lg:col-span-4">
            <p className="text-lg text-pretty text-graphite">
              Turn a pile of portraits into ID and passport photos that match. Batch ID finds each face, straightens it and crops it to
              size.
            </p>
            <Link className={buttonClass('primary', 'group mt-6')} to="/sign-up">
              Create an account
              <Icon name="arrow" className="size-5 transition-transform duration-200 ease-snap group-hover:translate-x-1" />
            </Link>
          </div>
        </section>

        {/* On phones the strip is wider than the screen, so the faces stay large. */}
        <div className="overflow-hidden">
          <Portraits aligned={aligned} className="-ml-[20vw] w-[180vw] sm:ml-0 sm:w-full" />
        </div>
        <div className="page flex flex-wrap items-center justify-between gap-x-8 gap-y-2 pt-3">
          <p className="text-graphite">{aligned ? 'After: eyes level, heads the same size.' : 'Before: seven photos, seven framings.'}</p>
          <button type="button" className="text-link min-h-11" onClick={() => setAligned(!aligned)}>
            {aligned ? 'Show before' : 'Line them up'}
          </button>
        </div>

        <section className="page py-16 md:py-24" aria-labelledby="steps-heading">
          <h2 id="steps-heading" className="text-title font-bold">
            Three steps for the whole batch
          </h2>
          <ol className="mt-10 grid gap-4 md:grid-cols-3">
            {STEPS.map(({ title, text, colour }) => (
              <li key={title} className={`flex min-h-56 flex-col justify-between gap-10 rounded-panel p-6 ${colour}`}>
                <h3 className="text-3xl font-bold tracking-tight">{title}</h3>
                <p className="text-pretty">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="bg-cobalt text-white" aria-labelledby="privacy-heading">
          <div className="page grid gap-x-6 gap-y-8 py-16 md:py-24 lg:grid-cols-12">
            <h2 id="privacy-heading" className="text-title font-bold lg:col-span-7">
              Your photos stay private, then disappear.
            </h2>
            <div className="space-y-5 text-lg lg:col-span-5">
              <p className="text-pretty">
                Your originals never leave your computer: faces are found and photos are cropped in your browser. Only the finished
                photos are stored. Only you can open them, and every batch is deleted automatically.
              </p>
              <p className="text-pretty">Faces are found only to position them. Batch ID never identifies or matches people.</p>
              <Link className={buttonClass('inverse', 'mt-3')} to="/sign-up">
                Start your first batch
              </Link>
            </div>
          </div>
        </section>
      </main>
      <footer className="page py-6">
        <Link className="text-link inline-flex min-h-11 items-center" to="/privacy">
          Privacy policy
        </Link>
      </footer>
    </>
  );
}
