import { useEffect, useState } from 'react';

type Hair = 'short' | 'long' | 'bun' | 'curly' | 'beard' | 'scarf' | 'bob';
interface Person {
  backdrop: string;
  skin: string;
  shade: string;
  hair: Hair;
  hairColour: string;
  top: string;
  /** How the photo was taken, before it is lined up. */
  raw: string;
}

const PEOPLE: Person[] = [
  { backdrop: '#dee6ff', skin: '#8d5a3c', shade: '#764830', hair: 'curly', hairColour: '#1d1513', top: '#ffeab0', raw: 'translate(9px, 14px) rotate(9deg) scale(0.72)' },
  { backdrop: '#2743e3', skin: '#f0c3a4', shade: '#dba685', hair: 'bob', hairColour: '#6b2f1c', top: '#ffffff', raw: 'translate(-8px, -11px) rotate(-7deg) scale(0.86)' },
  { backdrop: '#ffdfd5', skin: '#c98d62', shade: '#b17549', hair: 'beard', hairColour: '#241a17', top: '#1a30b3', raw: 'translate(5px, 20px) rotate(5deg) scale(0.66)' },
  { backdrop: '#ffeab0', skin: '#e2ab83', shade: '#ca9068', hair: 'scarf', hairColour: '#2743e3', top: '#1a30b3', raw: 'translate(-10px, 8px) rotate(-12deg) scale(0.78)' },
  { backdrop: '#1b1e26', skin: '#5f3b29', shade: '#4b2d1f', hair: 'short', hairColour: '#100c0b', top: '#ffdfd5', raw: 'translate(8px, -9px) rotate(8deg) scale(0.92)' },
  { backdrop: '#dee6ff', skin: '#f3cdb2', shade: '#deb092', hair: 'long', hairColour: '#c78a3b', top: '#14161b', raw: 'translate(-6px, 17px) rotate(6deg) scale(0.7)' },
  { backdrop: '#2743e3', skin: '#b67a50', shade: '#9d643d', hair: 'bun', hairColour: '#1a1211', top: '#ffeab0', raw: 'translate(9px, 6px) rotate(-9deg) scale(0.8)' },
];

/** Each photo is 70 by 90, like 35 × 45 mm. The eyes are 41 from the top. */
const EYE_LINE = '45.6%';
const FRINGE = 'M15 42C12 20 22 10 35 10s23 10 20 32c-2-9-5-14-9-18-8 5-18 5-24 3-4 4-6 8-7 15z';

function HairBehind({ hair, colour }: { hair: Hair; colour: string }) {
  if (hair === 'long') return <path d="M9 96C5 52 6 8 35 8s30 44 26 88z" fill={colour} />;
  if (hair === 'bob') return <path d="M10 64C6 34 10 8 35 8s29 26 25 56c-8 3-42 3-50 0z" fill={colour} />;
  if (hair === 'bun') return <circle cx="35" cy="6" r="9" fill={colour} />;
  if (hair === 'scarf') return <path d="M7 82C4 40 8 7 35 7s31 33 28 75c4 6 12 8 16 14H-9c4-6 12-8 16-14z" fill={colour} />;
  if (hair !== 'curly') return null;
  const curls = [[14, 40, 8], [12, 28, 9], [18, 17, 10], [29, 10, 10], [42, 10, 10], [53, 17, 10], [58, 28, 9], [56, 40, 8]] as const;
  return (
    <g fill={colour}>
      {curls.map(([x, y, r]) => (
        <circle key={x} cx={x} cy={y} r={r} />
      ))}
    </g>
  );
}

function HairInFront({ hair, colour }: { hair: Hair; colour: string }) {
  if (hair === 'scarf') {
    return <path d="M7 60C5 25 14 7 35 7s30 18 28 53c0 14-12 26-28 26S7 74 7 60zM35 18c-13 0-17 11-17 24s7 22 17 22 17-9 17-22-4-24-17-24z" fill={colour} />;
  }
  if (hair === 'curly') return <path d="M14 40c0-17 8-26 21-26s21 9 21 26c-3-9-9-14-21-14s-18 5-21 14z" fill={colour} />;
  if (hair === 'beard') {
    return (
      <g fill={colour}>
        <path d="M16 38C14 20 23 13 35 13s21 7 19 25c-2-7-4-11-7-13-7-2-17-2-24 0-3 2-5 6-7 13z" />
        <path d="M16 45c0 13 7 23 19 23s19-10 19-23c-3 6-5 8-9 8-4-2-16-2-20 0-4 0-6-2-9-8z" />
      </g>
    );
  }
  return <path d={FRINGE} fill={colour} />;
}

function Portrait({ person }: { person: Person }) {
  const { skin, shade, hair, hairColour, top } = person;
  return (
    <>
      <HairBehind hair={hair} colour={hairColour} />
      <path d="M-30 190C-30 100 4 82 26 78h18c22 4 56 22 56 112z" fill={top} />
      <path d="M26 56h18v21c0 6-4 10-9 10s-9-4-9-10z" fill={shade} />
      <ellipse cx="16" cy="43" rx="3.5" ry="5" fill={shade} />
      <ellipse cx="54" cy="43" rx="3.5" ry="5" fill={shade} />
      <path d="M16 38c0-14 8-22 19-22s19 8 19 22-6 28-19 28-19-14-19-28z" fill={skin} />
      <HairInFront hair={hair} colour={hairColour} />
      <path d="M24 35.5c2-1.5 5-1.5 7 0M39 35.5c2-1.5 5-1.5 7 0" stroke="#14161b" strokeWidth="1.5" strokeLinecap="round" fill="none" opacity="0.75" />
      <circle cx="27.5" cy="41" r="1.8" fill="#14161b" />
      <circle cx="42.5" cy="41" r="1.8" fill="#14161b" />
      <path d="M35 43v6.5h-2.5" stroke={shade} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M30.5 56c2.5 1.5 6.5 1.5 9 0" stroke={hair === 'beard' ? skin : shade} strokeWidth="1.8" strokeLinecap="round" fill="none" />
    </>
  );
}

interface PortraitsProps {
  count?: number;
  /** Lines the photos up, or shows them as they were taken. */
  aligned: boolean;
  className?: string;
}

/** A strip of drawn portraits that move until all eyes are on one line, which is what this application does. */
export function Portraits({ count = PEOPLE.length, aligned, className = '' }: PortraitsProps) {
  return (
    <div aria-hidden="true" className={`relative flex overflow-hidden ${className}`}>
      {PEOPLE.slice(0, count).map((person, index) => (
        <svg key={index} viewBox="0 0 70 90" className="aspect-7/9 min-w-0 flex-1 overflow-hidden" style={{ backgroundColor: person.backdrop }}>
          <g
            className="transition-transform duration-900 ease-snap"
            style={{ transform: aligned ? 'none' : person.raw, transformOrigin: '35px 45px', transitionDelay: `${index * 90}ms` }}
          >
            <Portrait person={person} />
          </g>
        </svg>
      ))}
      <span
        className="absolute inset-x-0 h-0.5 origin-left bg-guide transition-transform duration-1000 ease-snap"
        style={{ top: EYE_LINE, transform: aligned ? 'none' : 'scaleX(0)', transitionDelay: aligned ? '500ms' : '0ms' }}
      />
    </div>
  );
}

/** Starts with the photos as taken, then lines them up. */
export function useAlignment() {
  const [aligned, setAligned] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setAligned(true), 700);
    return () => clearTimeout(timer);
  }, []);
  return [aligned, setAligned] as const;
}
