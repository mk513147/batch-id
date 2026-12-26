import { EYES_FROM_CROWN, type Preset } from '@batch-id/contracts';

const BOX = { width: 200, height: 176 };

/** Printed length of a number of pixels, to a tenth of a millimetre. */
export const millimetres = (pixels: number, dpi: number) => Math.round((pixels / dpi) * 254) / 10;

/** A drawing of a photo size in its true proportions, with where the head and eyes go. */
export function SizePreview({ preset }: { preset: Preset }) {
  const scale = Math.min(150 / preset.width, 140 / preset.height);
  const [width, height] = [preset.width * scale, preset.height * scale];
  const [left, top] = [(BOX.width - width) / 2, 28];
  const middle = left + width / 2;
  const head = preset.headHeight * height;
  const crown = top + preset.eyeLine * height - head * EYES_FROM_CROWN;
  const eyes = top + preset.eyeLine * height;
  const chin = crown + head;
  return (
    <svg
      viewBox={`0 0 ${BOX.width} ${BOX.height}`}
      role="img"
      aria-label={`${millimetres(preset.width, preset.dpi)} by ${millimetres(preset.height, preset.dpi)} millimetres`}
      className="mx-auto block w-full max-w-72"
    >
      <clipPath id="size-frame">
        <rect x={left} y={top} width={width} height={height} />
      </clipPath>
      <rect x={left} y={top} width={width} height={height} className="fill-sky" />
      <g clipPath="url(#size-frame)" className="fill-ink">
        <ellipse cx={middle} cy={crown + head / 2} rx={head * 0.375} ry={head / 2} />
        <rect x={middle - head * 0.16} y={chin - head * 0.15} width={head * 0.32} height={head * 0.35} />
        <ellipse cx={middle} cy={chin + head * 0.72} rx={head * 0.85} ry={head * 0.62} />
      </g>
      <path d={`M${left} ${eyes}h${width}`} className="stroke-guide" strokeWidth="1.5" />
      <g className="fill-ink text-[11px] font-semibold" textAnchor="middle">
        <text x={middle} y={16}>
          {millimetres(preset.width, preset.dpi)} mm
        </text>
        <text x={left - 12} y={top + height / 2} transform={`rotate(-90 ${left - 12} ${top + height / 2})`}>
          {millimetres(preset.height, preset.dpi)} mm
        </text>
      </g>
    </svg>
  );
}
