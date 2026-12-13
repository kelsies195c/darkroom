// Darkroom demo film v4: problems first, one evening, no voice. Each beat is a real moment with a stake (an orange
// dinner photo, a street full of tourists, a plain sky), a two-line headline says it, and the real app handles it in
// darkened footage with a light band over the line that matters. A clock in the corner tells one evening. The ending
// flips from dark to light: what you keep or share, then the end card. The footage is the real app (CDP screencast at
// 2x, never mocked up); model and GPU waits are jump-cut and nothing is sped up. Every cut lands on the music's beat.
// Timeline and call ledger: timeline-v4.json (written by timeline-v4.py from the takes).
import React from 'react';
import {AbsoluteFill, Easing, Img, OffthreadVideo, Sequence, continueRender, delayRender, interpolate, staticFile, useCurrentFrame} from 'remotion';
import TL from './timeline-v4.json';

export const FPS = TL.fps;
export const STORY_V4_FRAMES = Math.round(TL.duration * FPS);
const fr = (s: number) => Math.round(s * FPS);
const CLAMP = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
const OUT = Easing.bezier(0.16, 1, 0.3, 1);
const IN = Easing.bezier(0.5, 0, 0.75, 0);
const INOUT = Easing.bezier(0.45, 0, 0.25, 1);

// the app's tokens (src/app/globals.css), plus the night they're shown in
const C = {
	paper: '#f8f1e5',
	paper2: '#fffaf2',
	bake: '#efe4d2',
	edge: '#e3d5c0',
	ink: '#2b211b',
	ink2: '#5a4a3f',
	ash: '#74645a',
	safe: '#cf3a24',
	glow: '#ff6a4a',
	night: '#140f0c',
	sun: '#f2b632',
};
const DISPLAY = '"Bricolage Grotesque", "IBM Plex Sans", sans-serif';
const BODY = '"IBM Plex Sans", sans-serif';
const MONO = '"IBM Plex Mono", monospace';

const FONTS: [string, string, FontFaceDescriptors][] = [
	['Bricolage Grotesque', 'fonts/bricolage-var.woff2', {weight: '200 800', stretch: '75% 100%'}],
	['IBM Plex Sans', 'fonts/ibmplexsans-500.woff2', {weight: '500'}],
	['IBM Plex Sans', 'fonts/ibmplexsans-600.woff2', {weight: '600'}],
	['IBM Plex Mono', 'fonts/ibmplexmono-500.woff2', {weight: '500'}],
];
let fontsLoading: Promise<void> | null = null;
const useFonts = () => {
	const [handle] = React.useState(() => delayRender('fonts'));
	React.useEffect(() => {
		fontsLoading =
			fontsLoading ??
			Promise.all(FONTS.map(([family, file, d]) => new FontFace(family, `url(${staticFile(file)})`, d).load().then((f) => void document.fonts.add(f)))).then(() => undefined);
		fontsLoading.then(() => continueRender(handle));
	}, [handle]);
};

// ---------------------------------------------------------------- beats and time
type Seg = [number, number, number];
type Rect = [number, number, number, number];
type BeatName = keyof typeof TL.beats;
type Beat = {at: number; take: keyof typeof TL.takes; segs: Seg[]; crop: number[]; n: number; clock: string};
const B = (name: BeatName) => TL.beats[name] as unknown as Beat;
const beatDur = (name: BeatName) => B(name).segs.reduce((n, [a, b, r]) => n + (b - a) / r, 0);
/** Film time of a source time inside a beat (a source time inside a cut maps to the next kept frame). */
const ft = (name: BeatName, src: number) => {
	const {at, segs} = B(name);
	let acc = at;
	for (const [a, b, r] of segs) {
		if (src <= b) return acc + Math.max(0, src - a) / r;
		acc += (b - a) / r;
	}
	return acc;
};
const at = (n: BeatName) => B(n).at;
const end = (n: BeatName) => B(n).at + beatDur(n);
const cut = (n: BeatName) => {
	const s = B(n).segs;
	return s.slice(1).reduce((acc, seg, i) => acc + (seg[0] - s[i][1]), 0);
};
const KEEP = TL.cards.keep.span as [number, number];
const END = TL.cards.end.span as [number, number];

const fade = (f: number, a: number, b: number, inF = 8, outF = 8) =>
	interpolate(f, [a, a + inF], [0, 1], {...CLAMP, easing: OUT}) * (1 - interpolate(f, [b - outF, b], [0, 1], {...CLAMP, easing: IN}));

// ---------------------------------------------------------------- the night (dark, a faint safelight), then the paper
const Backdrop: React.FC = () => {
	const f = useCurrentFrame();
	const t = f / FPS;
	const day = interpolate(f, [fr(KEEP[0]) - 6, fr(KEEP[0]) + 8], [0, 1], {...CLAMP, easing: INOUT});
	return (
		<AbsoluteFill style={{background: C.night}}>
			<AbsoluteFill style={{background: `radial-gradient(45% 55% at ${88 + Math.sin(t / 9) * 2}% -6%, rgba(207,58,36,0.16), rgba(207,58,36,0) 70%)`}} />
			<AbsoluteFill style={{opacity: day, background: `linear-gradient(180deg, ${C.paper2} 0%, ${C.paper} 60%, ${C.bake} 100%)`}} />
		</AbsoluteFill>
	);
};

// ---------------------------------------------------------------- headline: two short lines, the second in the accent
const Headline: React.FC<{a: number; b: number; l1: string; l2: string; light?: boolean}> = ({a, b, l1, l2, light}) => {
	const f = useCurrentFrame();
	const A = fr(a);
	const Bf = fr(b);
	if (f < A - 1 || f > Bf + 1) return null;
	// line 1 on the cut, line 2 two music beats later
	const line = (start: number, text: string, color: string) => {
		const p = interpolate(f, [start, start + 10], [0, 1], {...CLAMP, easing: OUT});
		const o = interpolate(f, [Bf - 6, Bf], [1, 0], CLAMP);
		return (
			<div style={{whiteSpace: 'nowrap', color, opacity: p * o, transform: `translateY(${(18 * (1 - p)).toFixed(1)}px)`, filter: `blur(${(8 * (1 - p)).toFixed(1)}px)`}}>
				{text}
			</div>
		);
	};
	return (
		<div style={{position: 'absolute', left: 96, bottom: 150, fontFamily: DISPLAY, fontWeight: 720, fontSize: 100, lineHeight: 1.02, letterSpacing: '-0.03em'}}>
			{line(A + 2, l1, light ? C.ink : C.paper)}
			{line(A + 2 + Math.round(TL.beat * 2 * FPS), l2, light ? C.safe : C.glow)}
		</div>
	);
};

/** One evening: the time, small, bottom left. */
const Clock: React.FC<{a: number; b: number; text: string; light?: boolean}> = ({a, b, text, light}) => {
	const f = useCurrentFrame();
	if (f < fr(a) - 1 || f > fr(b) + 1) return null;
	return (
		<div style={{position: 'absolute', left: 100, bottom: 70, fontFamily: MONO, fontWeight: 500, fontSize: 26, letterSpacing: '0.04em', color: light ? C.ash : 'rgba(248,241,229,0.62)', opacity: fade(f, fr(a), fr(b), 4, 4)}}>
			{text}
		</div>
	);
};

/** The honesty line, small, bottom right. */
const Note: React.FC<{a: number; b: number; text: string; light?: boolean}> = ({a, b, text, light}) => {
	const f = useCurrentFrame();
	if (f < fr(a) - 1 || f > fr(b) + 1) return null;
	return (
		<div style={{position: 'absolute', right: 48, bottom: 26, fontFamily: BODY, fontWeight: 500, fontSize: 20, color: light ? C.ash : 'rgba(248,241,229,0.55)', opacity: fade(f, fr(a) + 6, fr(b), 8, 4)}}>
			{text}
		</div>
	);
};

/** The model-call counter, only where it matters (a knob, a batch). */
const Calls: React.FC<{a: number; b: number; n: number; note: string}> = ({a, b, n, note}) => {
	const f = useCurrentFrame();
	if (f < fr(a) - 1 || f > fr(b) + 1) return null;
	return (
		<div style={{position: 'absolute', left: 100, top: 90, display: 'flex', alignItems: 'center', gap: 16, padding: '10px 22px 10px 20px', borderRadius: 14, background: 'rgba(43,33,27,0.92)', border: '1px solid rgba(248,241,229,0.14)', opacity: fade(f, fr(a) + 4, fr(b), 8, 4)}}>
			<span style={{fontFamily: DISPLAY, fontWeight: 700, fontSize: 60, lineHeight: 1, color: C.sun, fontVariantNumeric: 'tabular-nums'}}>{n}</span>
			<div style={{display: 'flex', flexDirection: 'column'}}>
				<span style={{fontFamily: BODY, fontWeight: 600, fontSize: 18, letterSpacing: '0.12em', color: C.paper}}>MODEL CALLS</span>
				<span style={{fontFamily: BODY, fontWeight: 500, fontSize: 16, color: '#cdb99d'}}>{note}</span>
			</div>
		</div>
	);
};

// ---------------------------------------------------------------- footage: a camera on a take, darkened, with a light band
type Key = {at: number; dur?: number; r: Rect; k: number};
const camAt = (keys: Key[], t: number) => {
	const st = (key: Key) => [key.r[0] + key.r[2] / 2, key.r[1] + key.r[3] / 2, key.r[2] * key.k, key.r[3] * key.k, Math.log(key.k)];
	let s = st(keys[0]);
	for (const key of keys.slice(1)) {
		if (t < key.at) break;
		const p = INOUT(Math.min(1, (t - key.at) / (key.dur ?? 0.8)));
		const e = st(key);
		s = s.map((v, i) => v + (e[i] - v) * p);
	}
	const [cx, cy, dw, dh, lk] = s;
	const k = Math.exp(lk);
	return {r: [cx - dw / 2 / k, cy - dh / 2 / k, dw / k, dh / k] as Rect, k};
};

/** A band of light over the line that matters (capture CSS px), from film time `at`: it sweeps in left to right and
 *  everything around it stays dark. */
type Band = {at: number; until?: number; rect: Rect};
const DIM = 0.5;

const Shot: React.FC<{name: BeatName; keys: Key[]; cx?: number; cy?: number; bands?: Band[]; dim?: number}> = ({name, keys, cx = 1210, cy = 520, bands = [], dim = DIM}) => {
	const f = useCurrentFrame();
	const a = fr(at(name));
	const b = fr(end(name));
	if (f < a - 1 || f > b + 1) return null;
	const t = f / FPS;
	const {r, k} = camAt(keys, t);
	const w = r[2] * k;
	const h = r[3] * k;
	const bt = B(name);
	const o = fade(f, a, b, 5, 4);
	const band = bands.find((x) => t >= x.at && t <= (x.until ?? end(name)));
	const sweep = band ? interpolate(t, [band.at, band.at + 0.5], [0, 1], {...CLAMP, easing: OUT}) : 0;
	const push = 1 + 0.03 * interpolate(f, [a, b], [0, 1], CLAMP);
	return (
		<div style={{position: 'absolute', left: cx - w / 2, top: cy - h / 2, width: w, height: h, borderRadius: 14, overflow: 'hidden', opacity: o, transform: `scale(${push.toFixed(4)})`, boxShadow: '0 30px 90px rgba(0,0,0,0.55), 0 0 0 1px rgba(248,241,229,0.08)'}}>
			<Sequence from={fr(bt.at)} durationInFrames={Math.max(1, fr(beatDur(name)) + 2)} layout="none">
				<OffthreadVideo
					src={staticFile(`clips/v4/${name}.mp4`)}
					muted
					style={{position: 'absolute', left: -(r[0] - bt.crop[0]) * k, top: -(r[1] - bt.crop[1]) * k, width: bt.crop[2] * k, height: bt.crop[3] * k, maxWidth: 'none'}}
				/>
			</Sequence>
			{band ? (
				<div
					style={{
						position: 'absolute',
						left: (band.rect[0] - r[0]) * k - 10,
						top: (band.rect[1] - r[1]) * k - 8,
						width: (band.rect[2] * k + 20) * sweep,
						height: band.rect[3] * k + 16,
						borderRadius: 6,
						boxShadow: `0 0 0 9999px rgba(10,7,5,${(dim + 0.12 * sweep).toFixed(3)}), 0 0 40px rgba(255,250,242,${(0.28 * sweep).toFixed(3)})`,
						background: `linear-gradient(90deg, rgba(255,250,242,0) 0%, rgba(255,250,242,${(0.1 * sweep).toFixed(3)}) 70%, rgba(255,250,242,0) 100%)`,
					}}
				/>
			) : (
				<AbsoluteFill style={{background: `rgba(10,7,5,${dim})`}} />
			)}
		</div>
	);
};

// the left side stays dark enough for the headline
const Shade: React.FC = () => {
	const f = useCurrentFrame();
	if (f >= fr(KEEP[0])) return null;
	return <AbsoluteFill style={{background: `linear-gradient(90deg, rgba(20,15,12,0.92) 0%, rgba(20,15,12,0.75) 38%, rgba(20,15,12,0) 66%)`}} />;
};

// ---------------------------------------------------------------- the light ending
const KeepCard: React.FC = () => {
	const f = useCurrentFrame();
	const [a, b] = KEEP.map(fr);
	if (f < a - 1 || f > b + 1) return null;
	const p = interpolate(f, [a + 4, a + 22], [0, 1], {...CLAMP, easing: OUT});
	const o = 1 - interpolate(f, [b - 6, b], [0, 1], CLAMP);
	const chip = (label: string, primary = false) => (
		<span style={{display: 'inline-flex', alignItems: 'center', padding: '12px 22px', borderRadius: 10, fontFamily: BODY, fontWeight: 600, fontSize: 24, background: primary ? C.ink : C.paper2, color: primary ? C.paper : C.ink, border: `1px solid ${primary ? C.ink : '#cdb99d'}`}}>{label}</span>
	);
	return (
		<div style={{position: 'absolute', left: 980, top: 150, width: 820, opacity: p * o, transform: `translateY(${(30 * (1 - p)).toFixed(1)}px) rotate(${(-1.2 * (1 - p)).toFixed(2)}deg)`}}>
			<div style={{background: '#fff', borderRadius: 18, padding: 28, boxShadow: '0 2px 4px rgba(74,50,30,0.1), 0 30px 80px rgba(74,50,30,0.22), 0 0 0 1px rgba(74,50,30,0.1)'}}>
				<Img src={staticFile('v4/kept.jpg')} style={{width: '100%', borderRadius: 8, display: 'block'}} />
				<div style={{display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 22}}>
					<span style={{fontFamily: DISPLAY, fontWeight: 700, fontSize: 46, color: C.ink, letterSpacing: '-0.02em'}}>90s Film</span>
					<span style={{fontFamily: MONO, fontWeight: 500, fontSize: 20, color: C.ash}}>exposure · wb · curve · fade · grain · leak</span>
				</div>
				<div style={{display: 'flex', gap: 14, marginTop: 20}}>
					{chip('Save look', true)}
					{chip('Copy link')}
					{chip('Batch…')}
				</div>
				<div style={{marginTop: 16, fontFamily: BODY, fontWeight: 500, fontSize: 19, color: C.ash}}>The link holds the program and the knob values, never the photo.</div>
			</div>
		</div>
	);
};

/** Roll, the app's film canister (src/app/studio/Roll.tsx), smiling. */
const Roll: React.FC<{size: number}> = ({size}) => (
	<svg width={size} height={size} viewBox="0 0 64 64">
		<path d="M46 40 h11 q4 0 4 4 v4 q0 3 -3 3 h-12 z" fill="#3a2a1f" />
		<rect x="27.5" y="2.5" width="9" height="6" rx="1.8" fill="#2b211b" />
		<rect x="15" y="7" width="34" height="7" rx="2.5" fill="#2b211b" />
		<rect x="16" y="13" width="32" height="38" rx="3" fill="#dc3f28" />
		<rect x="16" y="13" width="5" height="38" fill="#fff" opacity="0.18" />
		<rect x="15" y="50" width="34" height="7" rx="2.5" fill="#2b211b" />
		<rect x="16" y="20" width="32" height="22" fill="#fbf3e6" />
		<path d="M23.2 30 q2.8 -4 5.6 0 M35.2 30 q2.8 -4 5.6 0" stroke="#2b211b" strokeWidth="2" fill="none" strokeLinecap="round" />
		<circle cx="22.5" cy="34.5" r="2" fill="#f2a08f" opacity="0.8" />
		<circle cx="41.5" cy="34.5" r="2" fill="#f2a08f" opacity="0.8" />
		<path d="M28.5 34.5 q3.5 3.4 7 0" stroke="#2b211b" strokeWidth="1.9" fill="none" strokeLinecap="round" />
		<ellipse cx="24" cy="59.5" rx="4" ry="2.2" fill="#2b211b" />
		<ellipse cx="40" cy="59.5" rx="4" ry="2.2" fill="#2b211b" />
		<path d="M8 14 l1.6 3.6 3.6 1.6 -3.6 1.6 -1.6 3.6 -1.6 -3.6 -3.6 -1.6 3.6 -1.6z" fill="#f2b632" />
		<path d="M56 8 l1.1 2.4 2.4 1.1 -2.4 1.1 -1.1 2.4 -1.1 -2.4 -2.4 -1.1 2.4 -1.1z" fill="#f2b632" />
	</svg>
);

const End: React.FC = () => {
	const f = useCurrentFrame();
	const [a, b] = END.map(fr);
	if (f < a - 1) return null;
	const p = (d: number) => interpolate(f, [a + d, a + d + 14], [0, 1], {...CLAMP, easing: OUT});
	const out = interpolate(f, [b - 14, b], [0, 1], CLAMP);
	const st = (d: number) => ({opacity: p(d) * (1 - out), transform: `translateY(${(16 * (1 - p(d))).toFixed(1)}px)`});
	return (
		<AbsoluteFill style={{padding: '0 150px', justifyContent: 'center'}}>
			<div style={{display: 'flex', alignItems: 'center', gap: 56}}>
				<div style={{flex: 1}}>
					<div style={{fontFamily: DISPLAY, fontWeight: 760, fontSize: 150, letterSpacing: '-0.04em', color: C.ink, lineHeight: 1, ...st(0)}}>Darkroom</div>
					<div style={{fontFamily: DISPLAY, fontWeight: 700, fontSize: 76, letterSpacing: '-0.025em', lineHeight: 1.08, marginTop: 34, color: C.ink}}>
						<div style={st(8)}>Ask for a look.</div>
						<div style={st(8 + Math.round(TL.beat * 2 * FPS))}>
							Get the <span style={{color: C.safe}}>controls</span> for it.
						</div>
					</div>
					<div style={{marginTop: 46, fontFamily: BODY, fontWeight: 500, fontSize: 28, color: C.ink2, ...st(40)}}>Built with OpenUI · the model writes the interface</div>
					<div style={{marginTop: 18, fontFamily: MONO, fontWeight: 500, fontSize: 25, color: C.ash, ...st(48)}}>master.d1irw2e58xkecg.amplifyapp.com · github.com/kelsies195c/darkroom</div>
				</div>
				<div style={st(20)}>
					<Roll size={300} />
				</div>
			</div>
		</AbsoluteFill>
	);
};

// ---------------------------------------------------------------- the film
const APP: Rect = [0, 52, 1440, 848];
const RACK: Rect = [1048, 52, 392, 848];
const K = 1300 / 1440;

export const StoryV4: React.FC = () => {
	useFonts();
	return (
		<AbsoluteFill style={{background: C.night}}>
			<Backdrop />

			{/* 1. the problem: a dinner photo that came out orange */}
			<Shot name="orange" keys={[{at: 0, r: APP, k: K}, {at: 0.2, dur: 4.2, r: [40, 70, 990, 640], k: 1.32}]} dim={0.2} />
			{/* 2. say it in words: the rack streams in */}
			<Shot name="rack" keys={[{at: at('rack'), r: APP, k: K}, {at: ft('rack', 6.0), dur: 1.4, r: [560, 52, 880, 720], k: 1.3}]} bands={[{at: ft('rack', 6.2), rect: [1050, 80, 390, 330]}]} />
			{/* 3. the model writes the interface: the program and the rack, the same moment */}
			<Shot name="prog" cx={1180} cy={540} keys={[{at: at('prog'), r: RACK, k: 1.18}]} bands={[{at: ft('prog', 3.4), rect: [1077, 568, 335, 57]}]} />
			<Shot name="ctl" cx={1665} cy={540} keys={[{at: at('ctl'), r: RACK, k: 1.18}]} bands={[{at: ft('prog', 3.4), rect: [1069, 279, 351, 211]}]} />
			{/* 4. 90s film: a curve and grain knobs; a knob is turned, no model call */}
			<Shot name="film" keys={[{at: at('film'), r: APP, k: K}, {at: at('film') + 0.4, dur: 1.2, r: [700, 52, 740, 700], k: 1.4}]} bands={[{at: ft('film', 6.0), rect: [1048, 270, 392, 280]}]} />
			{/* 5. a street full of tourists: people chips, gone */}
			<Shot name="tourists" keys={[{at: at('tourists'), r: APP, k: K}, {at: ft('tourists', 40.6), dur: 1.0, r: [300, 52, 1140, 760], k: 1.15}]} bands={[{at: ft('tourists', 40.8), rect: [1048, 290, 392, 90]}]} />
			{/* 6. the two it missed: painted out */}
			<Shot name="paint" keys={[{at: at('paint'), r: [20, 60, 1020, 720], k: 1.15}]} />
			{/* 7. a plain blue sky: a sunset */}
			<Shot name="sky" keys={[{at: at('sky'), r: APP, k: K}, {at: ft('sky', 45.0), dur: 1.2, r: [20, 60, 1020, 720], k: 1.15}]} bands={[{at: ft('sky', 45.3), rect: [34, 82, 980, 260]}]} />
			{/* 8. not quite: another version */}
			<Shot name="versions" keys={[{at: at('versions'), r: [700, 200, 740, 560], k: 1.45}]} bands={[{at: ft('versions', 87.0), rect: [1048, 625, 392, 85]}]} />
			{/* 9. a missing control: asked for, there */}
			<Shot name="control" keys={[{at: at('control'), r: APP, k: K}, {at: ft('control', 10.6), dur: 1.0, r: [700, 300, 740, 560], k: 1.45}]} bands={[{at: ft('control', 11.0), rect: [1048, 670, 392, 140]}]} />
			{/* 10. four more photos, the same look, no model */}
			<Shot name="batch" keys={[{at: at('batch'), r: APP, k: K}, {at: ft('batch', 44.4), dur: 1.0, r: [250, 230, 940, 440], k: 1.45}]} bands={[{at: ft('batch', 44.8), rect: [280, 320, 880, 220]}]} />
			<Shade />
			<KeepCard />
			<End />

			<Headline a={at('orange')} b={end('orange')} l1="Dinner looked cosy." l2="The photo came out orange." />
			<Headline a={at('rack')} b={end('rack')} l1="Say what's wrong." l2="Get controls for it." />
			<Headline a={at('prog')} b={end('prog')} l1="The model writes" l2="the interface." />
			<Headline a={at('film')} b={end('film')} l1="Too crisp for a memory?" l2="Make it 90s film." />
			<Headline a={at('tourists')} b={end('tourists')} l1="The street is full" l2="of tourists." />
			<Headline a={at('paint')} b={end('paint')} l1="It missed two?" l2="Paint over them." />
			<Headline a={at('sky')} b={end('sky')} l1="A plain blue sky." l2="Ask for a sunset." />
			<Headline a={at('versions')} b={end('versions')} l1="Not quite it?" l2="Pick another version." />
			<Headline a={at('control')} b={end('control')} l1="Missing a control?" l2="Ask, and it's there." />
			<Headline a={at('batch')} b={end('batch')} l1="Four more photos." l2="Same look. Zero calls." />
			<Headline a={KEEP[0]} b={KEEP[1]} l1="Keep the look." l2="Or share it." light />

			{(['orange', 'rack', 'prog', 'film', 'tourists', 'paint', 'sky', 'versions', 'control', 'batch'] as BeatName[]).map((n) => (
				<Clock key={n} a={at(n)} b={end(n)} text={B(n).clock} />
			))}
			<Clock a={KEEP[0]} b={KEEP[1]} text={TL.cards.keep.clock as string} light />

			<Calls a={at('film')} b={end('film')} n={0} note="a recorded reply; knobs make none" />
			<Calls a={at('batch')} b={end('batch')} n={0} note="saved look, 4 photos" />

			<Note a={at('orange')} b={end('rack')} text="Live model, real speed. The model wait and the develop flash are cut" />
			<Note a={at('prog')} b={end('prog')} text="One recorded model reply at its real timing: its OpenUI Lang and the rack it renders" />
			<Note a={at('film')} b={end('film')} text="A recorded model reply; the knob is turned live" />
			<Note a={at('tourists')} b={end('paint')} text={`Live model. Removed by FLUX.2 klein on a local GPU; ${Math.round(cut('tourists') + cut('paint'))} s of waiting cut`} />
			<Note a={at('sky')} b={end('versions')} text={`Live model. Filled by FLUX.2 klein on a local GPU; ${Math.round(cut('sky') + cut('versions'))} s of waiting cut`} />
			<Note a={at('control')} b={end('control')} text="Live model, real speed. The model wait and the develop flash are cut" />
			<Note a={at('batch')} b={end('batch')} text="Applied from the saved program and values, in the browser" />
			<Note a={KEEP[0]} b={KEEP[1]} text="Save look and Copy link are in the app; the photo is from the 90s film take" light />
		</AbsoluteFill>
	);
};
