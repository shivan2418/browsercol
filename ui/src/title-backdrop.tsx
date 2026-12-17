// The title screen's parchment map (title-map.webp) as the page's backdrop, under the main menu (title-screen.tsx) and
// the start screen (start-screen.tsx), so that New Game opens its window over the map the player was looking at.
import type { ReactNode } from 'react';
import wordmark from '../brand/wordmark.svg';
import './title-backdrop.css';

/** The map, sized as the page's cover: the wordmark sits in its top cartouche whatever the window's shape. */
export function TitleBackdrop({ heading = false, children }: { heading?: boolean; children?: ReactNode }) {
  const name = <img src={wordmark} alt={heading ? 'BrowserCol' : ''} />;
  return (
    <div className="title-backdrop">
      <div className="title-art">
        {heading ? <h1 className="title-name">{name}</h1> : <div className="title-name">{name}</div>}
        {children}
      </div>
    </div>
  );
}
