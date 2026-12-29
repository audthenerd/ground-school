import type { CSSProperties, ReactNode } from 'react';
import { Play } from 'lucide-react';
import { briefingSize, readBriefing } from '@/lib/classroom/briefing';
import styles from './briefing-slide.module.css';

export { readBriefing };

type BriefingProps = {
  number: number;
  playLabel: string;
  onPlay?: () => void;
};

function PlayButton({ playLabel, onPlay }: Pick<BriefingProps, 'playLabel' | 'onPlay'>) {
  return onPlay ? (
    <button
      className={styles.playButton}
      type="button"
      data-testid="briefing-play"
      onClick={(e) => {
        e.stopPropagation();
        onPlay();
      }}
    >
      <Play aria-hidden="true" size="1.8em" fill="currentColor" />
      {playLabel}
    </button>
  ) : null;
}

function Banner({ number, children }: { number: number; children: ReactNode }) {
  return (
    <header>
      <svg aria-hidden="true" viewBox="0 0 320 200" fill="none" stroke="currentColor">
        <circle cx="173" cy="105" r="76" />
        <circle cx="173" cy="105" r="104" strokeDasharray="3 5" />
        <path d="M0 105H320M173 0V200M0 193L320 8" />
        <g
          transform="translate(173 105) rotate(57)"
          fill="#215782"
          stroke="#9adeff"
          strokeLinejoin="round"
        >
          <path d="M0 -95Q8 -77 9 -44L17 -34L19 -17L68 22V35L20 23L16 43L35 65V74L10 63L7 70H-7L-10 63L-35 74V65L-16 43L-20 23L-68 35V22L-19 -17L-17 -34L-9 -44Q-8 -77 0 -95Z" />
          <path d="M0 -57Q12 -32 0 -14Q-12 -32 0 -57Z M-9 -12L-7 70M9 -12L7 70M-20 23L-19 -17M20 23L19 -17M-68 22L-20 13M68 22L20 13M0 0V59" />
        </g>
      </svg>
      <div>
        Ground School <span>/</span> {String(number).padStart(2, '0')}
      </div>
      {children}
    </header>
  );
}

// Keep the original player mounted for media, effects, quizzes and interactive exercises.
export function BriefingFrame({
  number,
  children,
  ...controls
}: BriefingProps & { children: ReactNode }) {
  return (
    <div className={styles.frame}>
      <Banner number={number}>
        <PlayButton {...controls} />
      </Banner>
      <div className={styles.content}>{children}</div>
    </div>
  );
}

export function BriefingSlide({
  data,
  number,
  ...controls
}: BriefingProps & { data: NonNullable<ReturnType<typeof readBriefing>> }) {
  const size = briefingSize(data.items);
  const compact = size.title < 30;
  return (
    <section
      className={styles.slide}
      data-cover={!data.items.length}
      data-compact={compact || undefined}
      style={
        {
          '--briefing-title-row': `${size.title}%`,
          '--briefing-font': `${size.font}cqw`,
          '--briefing-badge': `${size.badge}cqw`,
          '--briefing-gap': `${size.gap}cqw`,
        } as CSSProperties
      }
    >
      <Banner number={number}>
        <h2
          style={{
            fontSize:
              data.title.length > 75
                ? '2.65cqw'
                : compact
                  ? '2.9cqw'
                  : data.title.length > 48
                    ? '3.25cqw'
                    : undefined,
          }}
        >
          {data.title}
        </h2>
      </Banner>
      <ol key={data.title}>
        {data.items.map((item, i) => {
          const ref = item.match(/\((Q\d+)\)$/);
          return (
            <li key={i}>
              <b>{String(i + 1).padStart(2, '0')}</b>
              <span>{ref ? item.slice(0, ref.index) : item}</span>
              {ref && <small>{ref[1]}</small>}
            </li>
          );
        })}
      </ol>
      <footer>
        <PlayButton {...controls} />
      </footer>
    </section>
  );
}
