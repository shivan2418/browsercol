// The title screen's parchment map (title-map.webp) as the page's backdrop, under the main menu (title-screen.tsx) and
// the start screen (start-screen.tsx), so that New Game opens its window over the map the player was looking at.
import wordmark from '../brand/wordmark.svg';
import { OfflineRing } from './offline-indicator';
import './title-backdrop.css';

/**
 * The map, sized as the page's cover: the wordmark sits in its top cartouche, and the offline copy's ring in its
 * compass, whatever the window's shape.
 */
export function TitleBackdrop({ heading = false }: { heading?: boolean }) {
  const name = <img src={wordmark} alt={heading ? 'BrowserCol' : ''} />;
  return (
    <div className="title-backdrop">
      <div className="title-art">
        {heading ? <h1 className="title-name">{name}</h1> : <div className="title-name">{name}</div>}
        <OfflineRing />
      </div>
    </div>
  );
}
