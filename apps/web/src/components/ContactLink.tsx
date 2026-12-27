/** Shows an email address or phone number as such, so that it can also be copied. */
export function ContactLink({ url }: { url: string }) {
  const text = url.startsWith('https:') ? url.slice('https://'.length) : url.replace(/^(mailto|tel):/, '').split('?')[0];
  return (
    <a className="text-link break-all" href={url}>
      {text}
    </a>
  );
}
