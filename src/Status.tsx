import {useEffect, useState} from 'react';
import {createApi, type AgentInfo} from './api';
import {attempt} from './toast';
import type {Settings} from './settings';

type Line = {label: string; value: string; ok: boolean | null};

const formatUptime = (seconds: number) => {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  return days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes}m` : `${minutes}m`;
};

/** What works right now, checked against the agent when the settings screen opens. */
export const Status = ({settings, onHueChanged}: {settings: Settings; onHueChanged: () => void}) => {
  const [lines, setLines] = useState<Line[]>([{label: 'Agent', value: 'checking…', ok: null}]);
  const [build, setBuild] = useState<AgentInfo['build']>(null);
  const [updating, setUpdating] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  /** Null until the agent says, and with an older agent, which cannot add a bridge. */
  const [hasHue, setHasHue] = useState<boolean | null>(null);
  const [isPairing, setPairing] = useState(false);
  /** Goes up when a bridge is added or removed, to check again. */
  const [checks, setChecks] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const api = createApi(settings);

    (async () => {
      let info: AgentInfo;

      try {
        info = await api.info();
      } catch (error) {
        if (!cancelled)
          setLines([{label: 'Agent', value: error instanceof Error ? error.message : 'unreachable', ok: false}]);

        return;
      }

      if (!cancelled) {
        setBuild(info.build ?? null);
        setHasHue(info.hue?.configured ?? null);
      }

      const next: Line[] = [
        {
          label: 'Agent',
          value: `${info.build ? `${info.build.sha} (${info.build.date.slice(0, 10)})` : `v${info.version ?? '?'}`}, up ${formatUptime(info.uptime ?? 0)}${info.mock ? ', mock' : ''}`,
          ok: true,
        },
        {label: 'Address', value: settings.agentUrl.replace(/^https?:\/\//, ''), ok: true},
      ];

      const [hk, hue, spotify] = await Promise.all([
        api.hkStatus().then(
          () => true,
          () => false,
        ),
        false === info.hue?.configured
          ? null
          : api.lights().then(
              lights => `${lights.filter(light => light.reachable).length}/${lights.length} reachable`,
              () => null,
            ),
        info.spotify.connected
          ? api.spotify.state().then(
              state => state.device?.name ?? 'idle',
              () => null,
            )
          : Promise.resolve(null),
      ]);

      next.push({label: 'Amp', value: hk ? 'answers' : 'no answer (off?)', ok: hk});
      if (false !== info.hue?.configured)
        next.push({label: 'Hue', value: hue ?? 'bridge unreachable', ok: null !== hue});
      next.push({
        label: 'Spotify',
        value: !info.spotify.configured
          ? 'not configured'
          : !info.spotify.connected
            ? 'not connected'
            : (spotify ?? 'error'),
        ok: info.spotify.configured && info.spotify.connected && null !== spotify,
      });
      next.push({
        label: 'Lyrics',
        value: !info.lyrics?.configured ? 'not configured' : info.lyrics.genius ? 'LRCLIB, then Genius' : 'LRCLIB',
        ok: info.lyrics?.configured ?? false,
      });

      if (!cancelled) setLines(next);
    })();

    return () => {
      cancelled = true;
    };
  }, [settings, checks]);

  /** Ask the agent to fetch the latest build, then wait for it to come back with a different one. */
  const updateAgent = () =>
    attempt(async () => {
      const api = createApi(settings);
      setUpdating('downloading…');
      const next = await api.update();
      setUpdating(`restarting into ${next.sha}…`);

      for (let attempt = 0; attempt < 30; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 2000));

        try {
          const info = await api.info();

          if (info.build?.sha === next.sha) {
            setBuild(info.build);

            return;
          }
        } catch {
          // still restarting
        }
      }

      throw new Error('The agent did not come back, check it on the Pi');
    }, '✅ Agent updated').finally(() => setUpdating(null));

  /** The agent finds the bridge and waits for its button, half a minute at most. */
  const addHue = () => {
    setPairing(true);

    return attempt(async () => {
      await createApi(settings).pairHue();
      setHasHue(true);
      setChecks(count => count + 1);
      onHueChanged();
    }, '✅ Hue bridge added').finally(() => setPairing(false));
  };

  const removeHue = () => {
    if (!window.confirm('Remove the Hue bridge? You can add it again here.')) return;

    attempt(async () => {
      await createApi(settings).forgetHue();
      setHasHue(false);
      setChecks(count => count + 1);
      onHueChanged();
    }, 'Hue bridge removed');
  };

  /** Restart Volumio's player, for when an AirPlay session stays stuck on "playing" and nothing else plays. */
  const restartVolumio = () => {
    setRestarting(true);

    return attempt(() => createApi(settings).restartVolumio(), '✅ Volumio restarted').finally(() =>
      setRestarting(false),
    );
  };

  return (
    <dl className="status-list">
      {lines.map(line => (
        <div key={line.label} className={`status-line ${false === line.ok ? 'bad' : ''}`}>
          <dt>{line.label}</dt>
          <dd>
            {null !== line.ok && <span className={`led ${line.ok ? 'on' : ''}`} />}
            <span className="value">{line.value}</span>
          </dd>
        </div>
      ))}
      <div className="status-line">
        <dt>Update</dt>
        <dd>
          <button type="button" className="key" disabled={null !== updating} onClick={updateAgent}>
            {updating ?? (build ? 'fetch latest build' : 'fetch latest build (local build now)')}
          </button>
        </dd>
      </div>
      {null !== hasHue && (
        <div className="status-line">
          <dt>Hue bridge</dt>
          <dd>
            <button type="button" className="key" disabled={isPairing} onClick={hasHue ? removeHue : addHue}>
              {isPairing ? "press the bridge's button…" : hasHue ? 'remove' : 'add a bridge'}
            </button>
          </dd>
        </div>
      )}
      {/* always there: Volumio needs it most when it stops answering, and the agent restarts it all the same */}
      <div className="status-line">
        <dt>Volumio</dt>
        <dd>
          <button type="button" className="key" disabled={restarting} onClick={restartVolumio}>
            {restarting ? 'restarting…' : 'restart player'}
          </button>
        </dd>
      </div>
    </dl>
  );
};
