import { type Device, finishInstall, install, thisDevice, useInstall } from './install';
import './phone.css';

const title: Record<Device, string> = { iphone: 'Put the game on your home screen', android: 'Put the game on your phone', desktop: 'Install the game' };

/** Explains how to install the game, until it is installed or the player has seen enough of it. */
export function InstallCard() {
  const how = useInstall();
  if (how === 'done') return null;
  const device = thisDevice();
  return (
    <section className="card phone-card">
      <h2>{title[device]}</h2>
      <p>It opens on the whole screen like an app and starts faster. There is nothing to download from a store.</p>
      {how === 'explain' && <Steps device={device} />}
      <div className="phone-buttons">
        {how === 'button' && <button type="button" className="plain" onClick={install}>Install</button>}
        <button type="button" className="quiet" onClick={(e) => {
          e.currentTarget.closest<HTMLElement>('[data-panel]')?.focus();
          finishInstall();
        }}>Do not show this again</button>
      </div>
    </section>
  );
}

function Steps({ device }: { device: Device }) {
  switch (device) {
    case 'iphone': return (
      <>
        <ol>
          <li>Open the Share menu of your browser. In Safari it can be behind the three dots.</li>
          <li>Choose “Add to Home Screen”.</li>
          <li>Open the game from there and sign in once more.</li>
        </ol>
        <p>On iPhones and iPads, notifications work only after this.</p>
      </>
    );
    case 'android': return <p>Open the menu of your browser and choose “Add to home screen” or “Install app”.</p>;
    case 'desktop': return <p>In Chrome and Edge, click the install symbol at the end of the address bar. In Safari on a Mac, choose File, then “Add to Dock”.</p>;
  }
}
