import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { buttonClass } from '../../components/Button.tsx';
import { ContactLink } from '../../components/ContactLink.tsx';
import { Logo } from '../../components/Logo.tsx';
import { PageHeader } from '../../components/PageHeader.tsx';
import { Section } from '../../components/Section.tsx';
import { formatDays } from '../../lib/format.ts';
import { plansQuery } from '../account/account-api.ts';
import { authOptionsQuery } from '../auth/auth-api.ts';

/** Change this together with the text. */
const UPDATED = '28 December 2026';

/** Everyone can open it, also without an account. What it says must match docs/STORAGE_AND_RETENTION.md. */
export function PrivacyPage() {
  const options = useQuery(authOptionsQuery).data;
  const plans = useQuery(plansQuery).data;
  const contact = options?.contactUrl;
  return (
    <>
      <header className="page flex items-center justify-between py-4">
        <Logo to="/" />
        <Link className={buttonClass('quiet')} to="/sign-in">
          Sign in
        </Link>
      </header>
      <main className="page pt-8 pb-20 md:pt-12">
        <PageHeader title="Privacy policy" text={`Last changed on ${UPDATED}`} />
        <div className="mt-10">
          <Section id="who" title="Who is responsible">
            <p>
              Batch ID prepares ID and passport photos.{' '}
              {options?.operatorName && <>It is run by {options.operatorName}, who is responsible for your data here. </>}
              {contact && (
                <>
                  For questions and requests about your data, contact us: <ContactLink url={contact} />
                </>
              )}
            </p>
          </Section>
          <Section id="photos" title="Your photos">
            <List>
              <li>
                <strong>Originals stay on your computer.</strong> Your browser finds the faces, crops the photos and replaces backgrounds. Originals are never
                sent to us.
              </li>
              <li>
                <strong>Finished photos are stored when you save them.</strong> With each one we keep its file name, the size of the
                original, the crop, the new background, any warnings, and a fingerprint that recognises the original when you choose it again. The
                fingerprint cannot be turned back into a photo.
              </li>
              <li>
                <strong>Face positions are used only to place the crop.</strong> They stay in your browser. Batch ID never identifies or
                compares people.
              </li>
              <li>
                <strong>Only your account can open your photos.</strong> We do not sell them, use them for advertising or train
                software with them.
              </li>
            </List>
          </Section>
          <Section id="keeping" title="How long photos are kept">
            <p>
              Every batch is deleted automatically, a fixed time after you create it. The time depends on your plan. You can delete a
              batch sooner on its page.
            </p>
            {plans && (
              <List>
                {plans.map((plan) => (
                  <li key={plan.id}>
                    {plan.name}: {formatDays(plan.retentionDays)}
                  </li>
                ))}
              </List>
            )}
            <p className="mt-3">
              Deleting a batch removes the finished photos, their file names, crops and fingerprints. The dates, the photo size and the
              number of photos stay in your history.
            </p>
          </Section>
          <Section id="account" title="Your account">
            <List>
              <li>
                <strong>Email address, plan and numbers.</strong> We keep your email address, when you joined, your plan and until when it is paid, the photo sizes
                you add and how many photos you save each month.
              </li>
              <li>
                <strong>Signing in with Google.</strong> Google tells us your name, email address and profile picture. They are kept with
                your sign-in details. We use only the email address, and get no access to anything else in your Google account.
              </li>
              <li>
                <strong>Signing in with a password.</strong> The password is stored only in a protected form that cannot be read.
              </li>
            </List>
            <p className="mt-3">
              These details are kept until your account is deleted. Your photos are then deleted at once, and normally everything else
              within two days.
            </p>
            <p className="mt-3">
              Every day we copy these details to a computer of our own, so that they are not lost if something breaks. The copies contain
              no photos or file names, and are normally deleted after 30 days. Details of a deleted account can stay in them until then.
            </p>
          </Section>
          <Section id="cookies" title="Cookies">
            <p>
              We use cookies to keep you signed in, and one that holds a random number for your browser. That one lasts up to 400 days,
              also after you sign out. Free accounts used in the same browser share one monthly allowance, and the number is how we count
              it. For Free accounts we keep it with the record of each photo saved, but not with the photo itself.
            </p>
            <p className="mt-3">There are no cookies for advertising or for following you on other websites.</p>
          </Section>
          <Section id="technical" title="Technical data">
            <p>
              Like every website, we receive your IP address. We use it to deliver the site and to stop repeated attempts to guess
              passwords. Our own logs record which addresses of the site were requested, when, and errors. They do not contain photos,
              file names, email addresses or IP addresses.
            </p>
          </Section>
          <Section id="companies" title="Companies that help us">
            <p>These companies process data for us, and may do so in other countries:</p>
            <List>
              <li>
                <strong>Cloudflare</strong> delivers the website and stores the finished photos.
              </li>
              <li>
                <strong>Supabase</strong> runs the database and the sign-in.
              </li>
              <li>
                <strong>Google</strong> confirms who you are, if you choose to sign in with Google.
              </li>
            </List>
            <p className="mt-3">We give your data to nobody else, unless the law requires it.</p>
          </Section>
          <Section id="others" title="Photos of other people">
            <p>If you prepare photos of other people, please make sure that they, or the parents of a child, agree to it.</p>
          </Section>
          <Section id="rights" title="Your choices">
            <p>
              You can delete your photos yourself at any time. You can also ask us which data we have about you, to correct it, or to
              delete your whole account. The law where you live may give you further rights, such as complaining to a data protection
              authority.
            </p>
          </Section>
          <Section id="changes" title="Changes">
            <p>If this policy changes, the new version appears here with a new date.</p>
          </Section>
        </div>
      </main>
    </>
  );
}

function List({ children }: { children: ReactNode }) {
  return <ul className="mt-3 list-disc space-y-2.5 pl-5 first:mt-0">{children}</ul>;
}
