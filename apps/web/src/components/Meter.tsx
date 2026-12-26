interface MeterProps {
  label: string;
  value: number;
  max: number;
  className?: string;
}

/** A thin progress bar that moves smoothly. */
export function Meter({ label, value, max, className = '' }: MeterProps) {
  return (
    <progress
      aria-label={label}
      value={value}
      max={max}
      className={`block h-1.5 appearance-none overflow-hidden rounded-full bg-line [&::-moz-progress-bar]:bg-cobalt [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-cobalt [&::-webkit-progress-value]:transition-all [&::-webkit-progress-value]:duration-300 ${className}`}
    />
  );
}
