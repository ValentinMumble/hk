import {useCallback, useEffect, useRef, useState, type CSSProperties} from 'react';
import type {Api, HueScene, Light} from './api';
import {Icon, type IconName} from './Icon';
import {Ticks} from './Readings';
import {attempt} from './toast';
import './Lights.css';

const COLORS = ['#ffffff', '#ffaa71', '#01a7c2', '#57b133', '#b13333', '#ff96ca'];
const DEBOUNCE_MS = 300;
const LONG_PRESS_MS = 450;
/** Placeholder tiles shown until the first read of the lights answers. */
const SKELETON_TILES = 6;

/** Icons by light name, like the old app did; anything else is a plain bulb. */
const ICONS: Record<string, IconName> = {
  boule: 'ball',
  strip: 'strip',
  pied: 'floorLamp',
  applique: 'wallLamp',
  porte: 'door',
};
const lightIcon = (name: string): IconName => ICONS[name.trim().toLowerCase()] ?? 'bulb';

const hslToHex = (hue: number, saturation: number, lightness: number) => {
  const channel = (offset: number) => {
    const k = (offset + hue / 30) % 12;
    const a = saturation * Math.min(lightness, 1 - lightness);
    const value = lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));

    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0');
  };

  return `#${channel(0)}${channel(8)}${channel(4)}`;
};

/** Point in the wheel (0-1 coordinates) to a colour: angle is the hue, distance from the centre the saturation. */
const wheelColor = (x: number, y: number) => {
  const dx = x - 0.5;
  const dy = y - 0.5;
  const hue = (Math.atan2(dx, -dy) * (180 / Math.PI) + 360) % 360;
  const saturation = Math.min(1, Math.sqrt(dx * dx + dy * dy) * 2);

  return hslToHex(hue, 1, 1 - saturation * 0.5);
};

const useDebounced = <T extends unknown[]>(callback: (...args: T) => void, delay: number) => {
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef(callback);
  latest.current = callback;

  return useCallback(
    (...args: T) => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => latest.current(...args), delay);
    },
    [delay],
  );
};

/** A scene's name, with its room when another scene has the same name. */
const sceneLabel = (scene: HueScene, scenes: HueScene[]) =>
  scene.room && scenes.some(other => other.id !== scene.id && other.name === scene.name)
    ? `${scene.name} · ${scene.room}`
    : scene.name;

const lightStyle = (light: Light): CSSProperties => ({'--light': light.color}) as CSSProperties;
/** A finger moving this far up or down on a tile dims it instead of tapping it. */
const DRAG_START_PX = 8;
/** Pixels of drag per percent of brightness. */
const DRAG_PX_PER_PERCENT = 1.5;

type LightsProps = {api: Api; onReachable: (isReachable: boolean) => void};

export const Lights = ({api, onReachable}: LightsProps) => {
  const [lights, setLights] = useState<Light[]>([]);
  const [brightness, setBrightness] = useState(100);
  const [activeColor, setActiveColor] = useState<string | null>(null);
  const [scenes, setScenes] = useState<HueScene[]>([]);
  const [activeScene, setActiveScene] = useState<string | null>(null);
  const [wheelPoint, setWheelPoint] = useState<{x: number; y: number} | null>(null);
  /** A lamp picked with a long press: colours and brightness then go to it alone. */
  const [target, setTarget] = useState<Light | null>(null);
  const pressTimer = useRef<number | undefined>(undefined);
  const longPressed = useRef(false);
  const isDragging = useRef(false);

  // Read quietly: when the bridge or the agent is out of reach, the header says so instead of a toast
  const [isReachable, setReachable] = useState(true);
  const [isLoaded, setLoaded] = useState(false);
  const refresh = useCallback(async () => {
    try {
      setLights(await api.lights());
      setReachable(true);
    } catch {
      setReachable(false);
    }
    setLoaded(true);
  }, [api]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => onReachable(isReachable), [isReachable, onReachable]);

  // Scenes are a bonus: when the agent or the bridge cannot list them, the row just stays out
  useEffect(() => {
    (async () => {
      try {
        setScenes(await api.scenes());
      } catch {
        setScenes([]);
      }
    })();
  }, [api]);

  const setColor = async (color: string, label = target ? `🌞 ${target.name}` : '🌞 Lights on') => {
    setActiveColor(color);
    setActiveScene(null);
    await attempt(
      () =>
        target
          ? api.setLight(target.id, {on: true, color, brightness: 100})
          : api.allLights({on: true, color, brightness: 100, effect: 'none'}),
      label,
      color,
    );
    setBrightness(100);
    refresh();
  };

  const allOff = async () => {
    setActiveColor(null);
    setActiveScene(null);
    await attempt(() => api.allLights({on: false}), '🌚 Lights off');
    refresh();
  };

  const recall = async (scene: HueScene) => {
    setActiveScene(scene.id);
    setActiveColor(null);
    await attempt(() => api.recallScene(scene.id), `✨ ${scene.name}`);
    refresh();
  };

  const startPress = (light: Light) => {
    longPressed.current = false;
    window.clearTimeout(pressTimer.current);
    pressTimer.current = window.setTimeout(() => {
      longPressed.current = true;
      setTarget(current => (current?.id === light.id ? null : light));
    }, LONG_PRESS_MS);
  };

  const endPress = () => window.clearTimeout(pressTimer.current);

  /** A drag up or down on a tile, from where it started: once it moves, it is no longer a tap or a long press. */
  const drag = useRef<{id: string; startY: number; startBrightness: number; isDragging: boolean} | null>(null);

  const commitLightBrightness = useDebounced((light: Light, value: number) => {
    attempt(() => api.setLight(light.id, {on: true, brightness: value}), `🔆 ${light.name} ${value}%`);
  }, DEBOUNCE_MS);

  const startDrag = (light: Light, event: React.PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      id: light.id,
      startY: event.clientY,
      startBrightness: light.on ? light.brightness : 0,
      isDragging: false,
    };
    startPress(light);
  };

  const moveDrag = (light: Light, event: React.PointerEvent<HTMLButtonElement>) => {
    const current = drag.current;

    if (!current || current.id !== light.id) return;

    const deltaY = current.startY - event.clientY;

    if (!current.isDragging && Math.abs(deltaY) < DRAG_START_PX) return;

    current.isDragging = true;
    endPress();
    const value = Math.round(Math.min(100, Math.max(1, current.startBrightness + deltaY / DRAG_PX_PER_PERCENT)));
    setLights(items => items.map(item => (item.id === light.id ? {...item, on: true, brightness: value} : item)));
    commitLightBrightness(light, value);
  };

  const endDrag = () => {
    endPress();
    // the click that ends a drag is not a tap: it is skipped once
    if (!drag.current?.isDragging) drag.current = null;
  };

  const tapLight = (light: Light) => {
    if (drag.current?.isDragging) {
      drag.current = null;

      return;
    }

    drag.current = null;
    toggle(light);
  };

  const toggle = (light: Light) =>
    attempt(async () => {
      if (longPressed.current) return;

      const {on} = await api.toggleLight(light.id);
      setLights(current => current.map(item => (item.id === light.id ? {...item, on} : item)));
    });

  const commitBrightness = useDebounced((value: number) => {
    attempt(
      () => (target ? api.setLight(target.id, {brightness: value}) : api.allLights({brightness: value})),
      `🔆 ${value}%`,
    ).then(refresh);
  }, DEBOUNCE_MS);

  const commitPicked = useDebounced((value: string) => setColor(value, '🎨 Lights on'), DEBOUNCE_MS);

  const pick = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    const dx = x - 0.5;
    const dy = y - 0.5;

    if (Math.sqrt(dx * dx + dy * dy) > 0.5) return;

    setWheelPoint({x, y});
    const color = wheelColor(x, y);
    commitPicked(color);
  };

  const onCount = lights.filter(light => light.on).length;

  return (
    <section className={`panel compact ${isReachable ? '' : 'offline'}`}>
      <header className="panel-header">
        <h2>
          <span className="mounts" />
          Hue
        </h2>
        {target ? (
          <button type="button" className="key on" onClick={() => setTarget(null)}>
            <span className="led" />
            <span className="name">{target.name}</span> ✕
          </button>
        ) : (
          <button type="button" className={`state ${isReachable ? '' : 'bad'}`} onClick={refresh}>
            <span className={`led ${isLoaded && isReachable ? 'on' : ''}`} />
            {!isLoaded ? 'Checking' : !isReachable ? 'Offline · retry' : onCount ? `${onCount} on` : 'All off'}
          </button>
        )}
      </header>
      <div className="panel-body">
        <div className="lights">
          {!isLoaded &&
            Array.from({length: SKELETON_TILES}, (_, index) => (
              <span key={index} className="light-skeleton skeleton" />
            ))}
          {lights.map(light => (
            <button
              key={light.id}
              type="button"
              className={`key light ${light.on ? 'on' : ''} ${light.reachable ? '' : 'dim'} ${target?.id === light.id ? 'targeted' : ''}`}
              style={lightStyle(light)}
              aria-pressed={light.on}
              aria-label={`${light.name} (drag up or down to dim, hold to colour it alone)`}
              title={light.name}
              onPointerDown={event => startDrag(light, event)}
              onPointerMove={event => moveDrag(light, event)}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onContextMenu={event => event.preventDefault()}
              onClick={() => tapLight(light)}
            >
              <span className="light-ring">
                <svg className="ring" viewBox="-20 -20 40 40" aria-hidden="true">
                  <circle r="17" />
                  {light.on && (
                    <circle
                      className="level"
                      r="17"
                      pathLength={100}
                      style={{strokeDasharray: `${light.brightness} 100`}}
                    />
                  )}
                </svg>
                <Icon name={lightIcon(light.name)} />
              </span>
              <span className="light-text">
                <span className="light-name name">{light.name}</span>
                <span className="light-state">
                  {!light.reachable ? 'Unreachable' : light.on ? `${light.brightness}%` : 'Off'}
                </span>
              </span>
            </button>
          ))}
        </div>
        <div className="swatches">
          {COLORS.map(color => (
            <button
              key={color}
              type="button"
              className={`swatch ${color === activeColor ? 'active' : ''}`}
              style={{background: color}}
              aria-label={`All lights ${color}`}
              onClick={() => setColor(color)}
            />
          ))}
        </div>
        {scenes.length > 0 && (
          <div className="scenes" role="group" aria-label="Scenes" data-no-swipe>
            {scenes.map(scene => (
              <button
                key={scene.id}
                type="button"
                className={`key name ${scene.id === activeScene ? 'on' : ''}`}
                onClick={() => recall(scene)}
              >
                {sceneLabel(scene, scenes)}
              </button>
            ))}
          </div>
        )}
        <div className="wheel-space">
          <div
            className="wheel"
            role="slider"
            aria-label="Colour wheel"
            onPointerDown={event => {
              isDragging.current = true;
              event.currentTarget.setPointerCapture(event.pointerId);
              pick(event);
            }}
            onPointerMove={event => {
              if (isDragging.current) pick(event);
            }}
            onPointerUp={() => {
              isDragging.current = false;
            }}
            onPointerCancel={() => {
              isDragging.current = false;
            }}
          >
            {wheelPoint && (
              <span
                className="wheel-dot"
                style={{
                  left: `${wheelPoint.x * 100}%`,
                  top: `${wheelPoint.y * 100}%`,
                  background: wheelColor(wheelPoint.x, wheelPoint.y),
                }}
              />
            )}
          </div>
        </div>
        <div className="brightness-row">
          <span className="status">🔅</span>
          <div className="fader">
            <Ticks ratio={brightness / 100} count={40} />
            <input
              type="range"
              min={1}
              max={100}
              value={brightness}
              aria-label="Brightness"
              onChange={event => {
                const value = Number(event.target.value);
                setBrightness(value);
                commitBrightness(value);
              }}
            />
          </div>
          <span className="status">🔆</span>
        </div>
      </div>
      <footer className="panel-footer">
        <span />
        <button type="button" className="key orange worded large" aria-label="All lights off" onClick={allOff}>
          <Icon name="power" />
          <span className="word">Off</span>
        </button>
        <span />
      </footer>
    </section>
  );
};
