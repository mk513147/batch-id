interface QuotaGridProps {
  used: number;
  reserved: number;
  max: number;
}

const CELLS = 50;

/** This month's allowance as 50 small frames. On larger plans each one stands for several photos. */
export function QuotaGrid({ used, reserved, max }: QuotaGridProps) {
  const cells = Math.min(CELLS, max);
  // Rounded up, so a single used photo is already visible.
  const upTo = (photos: number) => Math.min(cells, Math.ceil((photos / max) * cells));
  const [filled, held] = [upTo(used), upTo(used + reserved)];
  return (
    <div aria-hidden="true" className="grid grid-cols-10 gap-1 sm:grid-cols-[repeat(25,minmax(0,1fr))]">
      {Array.from({ length: cells }, (_, index) => (
        <span
          key={index}
          className={`aspect-7/9 rounded-[3px] ${
            index < filled ? 'animate-pop bg-ink' : index < held ? 'animate-working bg-cobalt' : 'bg-white/70'
          }`}
          style={index < filled ? { animationDelay: `${index * 12}ms` } : undefined}
        />
      ))}
    </div>
  );
}
