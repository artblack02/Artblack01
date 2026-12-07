import { useEffect, useRef } from 'react';
import { mountSampler } from './e2s/sampler';

export default function App() {
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!rootRef.current) return;
    return mountSampler(rootRef.current);
  }, []);

  return (
    <div id="app" ref={rootRef}>
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
        <defs>
          <radialGradient id="kg" cx="40%" cy="35%" r="70%">
            <stop offset="0%" stopColor="#4a4d54" />
            <stop offset="100%" stopColor="#1d1f23" />
          </radialGradient>
        </defs>
      </svg>

      <header className="topbar">
        <div className="brand">
          <svg viewBox="0 0 40 24" width="40" height="24" aria-hidden="true">
            <rect x="1" y="1" width="10" height="10" rx="2" fill="var(--red)" />
            <rect x="14" y="1" width="10" height="10" rx="2" fill="currentColor" opacity=".35" />
            <rect x="27" y="1" width="10" height="10" rx="2" fill="currentColor" opacity=".35" />
            <rect x="1" y="13" width="10" height="10" rx="2" fill="currentColor" opacity=".35" />
            <rect x="14" y="13" width="10" height="10" rx="2" fill="var(--red)" />
            <rect x="27" y="13" width="10" height="10" rx="2" fill="currentColor" opacity=".35" />
          </svg>
          <div>
            <div className="brand-name">
              e2s <b>web sampler</b>
            </div>
            <div className="brand-sub">electribe sampler emulation</div>
          </div>
        </div>
        <nav className="mode-switch" id="modeSwitch" aria-label="Mode">
          <button type="button" className="on" data-mode="player">
            Player
          </button>
          <button type="button" data-mode="edit">
            Sample Edit
          </button>
          <button type="button" data-mode="bank">
            Bank Builder
          </button>
        </nav>
        <div className="file-actions">
          <label className="btn" title="Load an e2sSample.all sample library file">
            <input type="file" id="loadAllInput" accept=".all" hidden />
            Load .all
          </label>
          <label className="btn" title="Load an e2sSample.all, .e2sallpat or .e2spat file">
            <input type="file" id="fileInput" accept=".all,.e2sallpat,.e2spat" multiple hidden />
            Load file
          </label>
          <button className="btn" id="exportAll" type="button" title="Download all 250 patterns as .e2sallpat">
            Export .e2sallpat
          </button>
          <button className="btn" id="exportPat" type="button" title="Download the current pattern as .e2spat">
            Export .e2spat
          </button>
          <button className="btn" id="renderWav" type="button" title="Render one pass of the pattern to a WAV file">
            Render WAV
          </button>
        </div>
      </header>

      <div id="loading" className="loading">
        <div className="spinner" />
        <div id="loadingText">Preparing sample library…</div>
      </div>

      <main className="bank" id="bank" hidden />
      <main className="sample-edit" id="sampleEdit" hidden />
      <main className="layout" id="layout" hidden>
        <div className="deck">
          <section className="panel top">
            <div className="lcd-wrap">
              <div className="lcd" id="lcd">
                <canvas id="scope" aria-hidden="true" />
                <div className="lcd-row1">
                  <span id="lcdPatNum">001</span>
                  <span id="lcdPatName">Starter Groove</span>
                </div>
                <div className="lcd-row2">
                  <span id="lcdMsg">PART 01</span>
                  <span id="lcdBar">1.01</span>
                </div>
              </div>
              <div className="pat-nav">
                <button className="btn sm" id="patPrev" type="button" aria-label="Previous pattern">
                  ◀
                </button>
                <select id="patSelect" aria-label="Pattern" />
                <button className="btn sm" id="patNext" type="button" aria-label="Next pattern">
                  ▶
                </button>
              </div>
            </div>
            <div className="transport">
              <button className="tbtn" id="recBtn" type="button" aria-label="Record">
                <span className="dot" />
                Rec
              </button>
              <button className="tbtn" id="stopBtn" type="button" aria-label="Stop">
                <span className="sq" />
                Stop
              </button>
              <button className="tbtn play" id="playBtn" type="button" aria-label="Play">
                <span className="tri" />
                Play
              </button>
            </div>
            <div className="pat-params" id="patParams" />
            <div className="xy-wrap">
              <div className="xy-head">
                <span className="label">Master FX</span>
                <select id="mfxType" aria-label="Master FX type" />
                <button className="btn sm toggle" id="mfxHold" type="button">
                  Hold
                </button>
              </div>
              <div className="xy" id="xyPad">
                <div className="xy-grid" />
                <div className="xy-dot" id="xyDot" />
                <div className="xy-hint">touch to engage</div>
              </div>
            </div>
          </section>

          <section className="panel edit">
            <div className="part-head">
              <div className="part-badge" id="partBadge">
                01
              </div>
              <div className="part-title">
                <div id="partOscName" className="osc-name">
                  909 Kick
                </div>
                <div id="partOscMeta" className="osc-meta">
                  Kick · #019
                </div>
              </div>
              <button className="btn sm" id="browseBtn" type="button">
                Browse samples
              </button>
            </div>
            <div className="knob-groups" id="knobGroups" />
          </section>

          <section className="panel seq">
            <div className="seq-head">
              <span className="label">Step sequencer</span>
              <span className="hint">Click a step to add or remove a note. Shift-click to inspect.</span>
              <button
                className="btn sm primary"
                id="autoPopBtn"
                type="button"
                style={{ marginLeft: 'auto' }}
                title="Analyze user samples (slots 501–999) and fill all 250 patterns across every pad (kick-like on 1–2, snare-like on 5–6)"
              >
                Auto-populate patterns
              </button>
            </div>
            <div className="grid-scroll">
              <div className="grid" id="grid" />
            </div>
          </section>

          <section className="panel pads-panel">
            <div className="pads-head">
              <div className="seg" id="padMode">
                <button type="button" data-mode="trigger" className="on">
                  Trigger
                </button>
                <button type="button" data-mode="seq">
                  Sequencer
                </button>
                <button type="button" data-mode="keyboard">
                  Keyboard
                </button>
              </div>
              <div className="seg" id="barSel" />
              <div className="seg" id="octSel">
                <button type="button" data-oct="-1" aria-label="Octave down">
                  Oct −
                </button>
                <span id="octVal">C3</span>
                <button type="button" data-oct="1" aria-label="Octave up">
                  Oct +
                </button>
              </div>
            </div>
            <div className="midi-bar" id="midiBar">
              <div className="midi-group">
                <span className="label">USB MIDI</span>
                <button type="button" className="led-btn" id="midiConnectBtn">
                  Connect MIDI
                </button>
                <select id="midiDeviceSel" aria-label="USB MIDI input device" disabled>
                  <option value="all">No MIDI devices</option>
                </select>
              </div>
              <div className="midi-group">
                <div className="seg" id="midiRouteSeg" aria-label="MIDI channel routing">
                  <button type="button" className="on" data-route="active" title="Any MIDI channel plays the selected synth/sample part chromatically">
                    Active Part
                  </button>
                  <button type="button" data-route="channels" title="MIDI channels 1–16 trigger and play Parts 1–16 chromatically">
                    Ch 1–16 → Parts 1–16
                  </button>
                </div>
                <button type="button" className="led-btn on" id="midiVelBtn" title="Use incoming MIDI note velocity (off = fixed 100)">
                  Velocity
                </button>
              </div>
              <div className="midi-group midi-status-group">
                <span className="midi-readout" id="midiEvent" title="Last received MIDI note event">
                  READY
                </span>
                <button type="button" className="btn sm" id="midiPanicBtn" title="Release all held or sustained MIDI notes">
                  Panic
                </button>
              </div>
            </div>
            <div className="pads" id="pads" />
          </section>
        </div>

        <aside className="side">
          <div className="tabs" role="tablist">
            <button type="button" data-tab="step" className="on" role="tab">
              Step
            </button>
            <button type="button" data-tab="samples" role="tab">
              Samples
            </button>
            <button type="button" data-tab="patterns" role="tab">
              Patterns
            </button>
            <button type="button" data-tab="files" role="tab">
              Files
            </button>
          </div>
          <div className="tab-body" id="tab-step" />
          <div className="tab-body" id="tab-samples" hidden />
          <div className="tab-body" id="tab-patterns" hidden />
          <div className="tab-body" id="tab-files" hidden />
        </aside>
      </main>
      <div id="drop" className="drop" hidden>
        <div>Drop e2sSample.all, .e2sallpat or .e2spat</div>
      </div>
      <div id="toast" className="toast" hidden />
    </div>
  );
}
