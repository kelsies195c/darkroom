// Darkroom demo film. Darkroom's own look: warm graphite walls lit by a dim safelight, Saira Condensed for
// headlines, IBM Plex Sans for text, safelight red only where something is live. The real app (CDP screencast at
// 2x, never mocked up) is shown as cropped floating cards; each card has a camera (crop rect + zoom keyframes)
// that eases between framings. Model waits are jump-cut, nothing is sped up. Timeline, call ledger and voice cues:
// timeline.json (written by timeline.py from the takes).
import React from 'react';
import {AbsoluteFill, Easing, OffthreadVideo, Sequence, continueRender, delayRender, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import TL from './timeline.json';

export const FPS = TL.fps;
export const W = 1920;
export const H = 1080;
export const STORY_FRAMES = Math.round(TL.duration * FPS);
const fr = (s: number) => Math.round(s * FPS);
const CLAMP = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
const OUT = Easing.bezier(0.16, 1, 0.3, 1);
const IN = Easing.bezier(0.5, 0, 0.75, 0);
const INOUT = Easing.bezier(0.45, 0, 0.25, 1);

const C = {
	ink: '#0c0a09',
	wall: '#141110',
	wall2: '#1a1615',
	steel: '#efe8e2',
	soft: '#cfc6bf',
	muted: '#8f857f',
	safe: '#e8432c',
	safeInk: '#1a0603',
};
const DISPLAY = '"Saira Condensed", "IBM Plex Sans", sans-serif';
const BODY = '"IBM Plex Sans", sans-serif';

// ---------------------------------------------------------------- fonts
const FONTS: [string, string, string][] = [
	['Saira Condensed', 'fonts/sairacondensed-600.woff2', '600'],
	['Saira Condensed', 'fonts/sairacondensed-700.woff2', '700'],
	['IBM Plex Sans', 'fonts/ibmplexsans-400.woff2', '400'],
	['IBM Plex Sans', 'fonts/ibmplexsans-500.woff2', '500'],
	['IBM Plex Sans', 'fonts/ibmplexsans-600.woff2', '600'],
];
let fontsLoading: Promise<void> | null = null;
const useFonts = () => {
	const [handle] = React.useState(() => delayRender('fonts'));
	React.useEffect(() => {
		fontsLoading =
			fontsLoading ??
			Promise.all(
				FONTS.map(([family, file, weight]) =>
					new FontFace(family, `url(${staticFile(file)})`, {weight}).load().then((f) => {
						document.fonts.add(f);
					}),
				),
			).then(() => undefined);
		fontsLoading.then(() => continueRender(handle));
	}, [handle]);
};

// ---------------------------------------------------------------- beats and time
type Seg = [number, number, number];
type BeatName = keyof typeof TL.beats;
type TakeName = keyof typeof TL.takes;
const B = (name: BeatName) => TL.beats[name] as unknown as {at: number; take: TakeName; segs: Seg[]; crop: number[]};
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
const end = (n: BeatName) => B(n).at + beatDur(n);

/** Counter steps for a stretch of beats from one take: every logged model request of that take from `from` on. */
const ledger = (beat: BeatName, from: number, base = 0): [number, number][] => {
	const calls = (TL.takes[B(beat).take] as {calls: number[]}).calls.filter((c) => c >= from).sort((a, b) => a - b);
	return [[0, base], ...calls.map((c, i) => [ft(beat, c), base + i + 1] as [number, number])];
};

const blurInOut = (f: number, a: number, b: number, o: {inDur?: number; outDur?: number; blur?: number; rise?: number} = {}) => {
	const {inDur = 12, outDur = 10, blur = 16, rise = 10} = o;
	const pin = interpolate(f, [a, a + inDur], [0, 1], {...CLAMP, easing: OUT});
	const pout = interpolate(f, [b - outDur, b], [0, 1], {...CLAMP, easing: IN});
	return {
		opacity: Math.min(pin * 1.5, 1) * (1 - pout),
		filter: `blur(${(blur * (1 - pin) + blur * pout).toFixed(2)}px)`,
		transform: `translateY(${(rise * (1 - pin)).toFixed(2)}px)`,
	};
};

// ---------------------------------------------------------------- backdrop: a darkroom wall under a safelight
const Backdrop: React.FC = () => {
	const f = useCurrentFrame();
	const t = f / FPS;
	const breathe = 0.11 + 0.025 * Math.sin(t / 2.2);
	return (
		<AbsoluteFill style={{background: `linear-gradient(180deg, ${C.wall2} 0%, ${C.wall} 55%, ${C.ink} 100%)`}}>
			<AbsoluteFill
				style={{
					background: [
						`radial-gradient(42% 52% at ${84 + Math.sin(t / 9) * 2}% ${-6 + Math.cos(t / 8) * 2}%, rgba(232,67,44,${breathe.toFixed(3)}), rgba(232,67,44,0) 70%)`,
						`radial-gradient(50% 60% at 6% 108%, rgba(232,67,44,0.05), rgba(232,67,44,0) 72%)`,
						'radial-gradient(120% 90% at 50% 50%, rgba(0,0,0,0) 50%, rgba(0,0,0,0.45) 100%)',
					].join(','),
				}}
			/>
		</AbsoluteFill>
	);
};

// ---------------------------------------------------------------- words
type Word = {w: string; accent?: boolean};
const parse = (line: string): Word[] => line.split(' ').map((w) => (w.startsWith('*') ? {w: w.slice(1), accent: true} : {w}));
const Words: React.FC<{lines: string[]; starts: number[]; end: number; size: number; weight?: number; stagger?: number; color?: string; font?: string; align?: 'center' | 'left'; tracking?: string}> = ({
	lines,
	starts,
	end: e,
	size,
	weight = 700,
	stagger = 4,
	color = C.steel,
	font = DISPLAY,
	align = 'center',
	tracking = '0',
}) => {
	const f = useCurrentFrame();
	let k = 0;
	const total = lines.reduce((n, l) => n + parse(l).length, 0);
	return (
		<div style={{fontFamily: font, fontWeight: weight, fontSize: size, letterSpacing: tracking, lineHeight: 1.04, color, textAlign: align}}>
			{lines.map((l, li) => (
				<div key={li} style={{whiteSpace: 'nowrap'}}>
					{parse(l).map((wd, wi, arr) => {
						const i = k++;
						const st = blurInOut(f, starts[li] + wi * stagger, e - (total - i) * 1.2, {inDur: 11, outDur: 9, blur: 16, rise: 0});
						return (
							<span key={wi} style={{display: 'inline-block', marginRight: wi < arr.length - 1 ? '0.24em' : 0, color: wd.accent ? C.safe : undefined, ...st}}>
								{wd.w}
							</span>
						);
					})}
				</div>
			))}
		</div>
	);
};

/** One-line caption over the cards. */
const Caption: React.FC<{text: string; a: number; b: number}> = ({text, a, b}) => {
	const f = useCurrentFrame();
	if (f < fr(a) - 2 || f > fr(b) + 2) return null;
	return (
		<div style={{position: 'absolute', left: 0, right: 0, top: 30, display: 'flex', justifyContent: 'center'}}>
			<Words lines={[text]} starts={[fr(a)]} end={fr(b)} size={60} stagger={2} />
		</div>
	);
};

/** Small source note, bottom left. */
const Tag: React.FC<{text: string; a: number; b: number; dot?: string}> = ({text, a, b, dot = C.safe}) => {
	const f = useCurrentFrame();
	if (f < fr(a) - 2 || f > fr(b) + 2) return null;
	return (
		<div style={{position: 'absolute', left: 48, bottom: 20, fontFamily: BODY, fontWeight: 500, fontSize: 22, color: C.soft, display: 'flex', alignItems: 'center', gap: 12, ...blurInOut(f, fr(a), fr(b), {blur: 8, rise: 0, inDur: 14, outDur: 10})}}>
			<span style={{width: 10, height: 10, borderRadius: 5, background: dot, boxShadow: `0 0 10px ${dot}`}} />
			{text}
		</div>
	);
};

/** Model-call counter, top right; `steps` are [film time, count] from the recorder's ledger. */
const Calls: React.FC<{a: number; b: number; steps: [number, number][]; note: string}> = ({a, b, steps, note}) => {
	const f = useCurrentFrame();
	if (f < fr(a) - 2 || f > fr(b) + 2) return null;
	const t = f / FPS;
	let n = steps[0][1];
	let changed = -99;
	for (const [at, v] of steps)
		if (t >= at) {
			if (v !== n) changed = at;
			n = v;
		}
	const since = t - changed;
	const pop = since >= 0 && since < 0.6 ? Math.sin((since / 0.6) * Math.PI) : 0;
	return (
		<div
			style={{
				position: 'absolute',
				right: 44,
				top: 26,
				display: 'flex',
				alignItems: 'center',
				gap: 16,
				padding: '10px 22px 10px 20px',
				borderRadius: 14,
				background: 'rgba(12,10,9,0.8)',
				border: '1px solid rgba(255,255,255,0.1)',
				boxShadow: '0 10px 30px rgba(0,0,0,0.4)',
				...blurInOut(f, fr(a), fr(b), {blur: 8, rise: 0, inDur: 12, outDur: 10}),
			}}
		>
			<div style={{display: 'flex', flexDirection: 'column', alignItems: 'flex-end'}}>
				<span style={{fontFamily: BODY, fontWeight: 600, fontSize: 19, letterSpacing: '0.12em', color: C.soft}}>MODEL CALLS</span>
				<span style={{fontFamily: BODY, fontWeight: 500, fontSize: 17, color: C.muted}}>{note}</span>
			</div>
			<span
				style={{
					fontFamily: DISPLAY,
					fontWeight: 700,
					fontSize: 64,
					lineHeight: 1,
					minWidth: 44,
					textAlign: 'center',
					fontVariantNumeric: 'tabular-nums',
					color: n === 0 ? C.safe : C.steel,
					transform: `scale(${(1 + 0.35 * pop).toFixed(3)})`,
					textShadow: pop > 0 ? `0 0 ${(26 * pop).toFixed(1)}px rgba(232,67,44,0.95)` : undefined,
				}}
			>
				{n}
			</span>
		</div>
	);
};

// ---------------------------------------------------------------- cards and cameras
type Rect = [number, number, number, number];
type Key = {at: number; dur?: number; r: Rect; k: number};
// The camera eases the crop's centre and the card's size linearly and the zoom in log space.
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

const SHADOW = '0 2px 4px rgba(0,0,0,0.3), 0 14px 30px rgba(0,0,0,0.4), 0 40px 90px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,255,255,0.07)';

const Footage: React.FC<{name: BeatName; r: Rect; k: number}> = ({name, r, k}) => {
	const b = B(name);
	return (
		<Sequence from={fr(b.at)} durationInFrames={Math.max(1, fr(beatDur(name)) + 2)} layout="none">
			<OffthreadVideo
				src={staticFile(`clips/${name}.mp4`)}
				muted
				style={{position: 'absolute', left: -(r[0] - b.crop[0]) * k, top: -(r[1] - b.crop[1]) * k, width: b.crop[2] * k, height: b.crop[3] * k, maxWidth: 'none'}}
			/>
		</Sequence>
	);
};

/** A spotlight ring around a region (capture CSS px) of the card, from film time `at`. */
type Ring = {at: number; until: number; rect: Rect; label?: string; dim?: number};
const RingView: React.FC<{ring: Ring; r: Rect; k: number}> = ({ring, r, k}) => {
	const f = useCurrentFrame();
	const t = f / FPS;
	if (t < ring.at - 0.05 || t > ring.until + 0.4) return null;
	const pin = interpolate(t, [ring.at, ring.at + 0.45], [0, 1], {...CLAMP, easing: OUT});
	const pout = interpolate(t, [ring.until, ring.until + 0.4], [0, 1], {...CLAMP, easing: IN});
	const o = pin * (1 - pout);
	const pad = 8;
	return (
		<div
			style={{
				position: 'absolute',
				left: (ring.rect[0] - r[0]) * k - pad,
				top: (ring.rect[1] - r[1]) * k - pad,
				width: ring.rect[2] * k + pad * 2,
				height: ring.rect[3] * k + pad * 2,
				borderRadius: 10,
				border: `3px solid ${C.safe}`,
				opacity: o,
				transform: `scale(${(1.04 - 0.04 * pin).toFixed(4)})`,
				boxShadow: `0 0 0 9999px rgba(8,6,5,${((ring.dim ?? 0.35) * o).toFixed(3)}), 0 0 30px rgba(232,67,44,${(0.55 * o).toFixed(3)})`,
			}}
		>
			{ring.label ? (
				<div style={{position: 'absolute', right: -4, top: -44, padding: '5px 14px', borderRadius: 8, background: C.safe, color: '#fff', fontFamily: BODY, fontWeight: 600, fontSize: 22, whiteSpace: 'nowrap'}}>{ring.label}</div>
			) : null}
		</div>
	);
};

/** A floating card showing a beat through a camera. */
const Card: React.FC<{name: BeatName; keys: Key[]; enter: number; exit: number; cx?: number; cy?: number; rings?: Ring[]; push?: number; children?: React.ReactNode}> = ({
	name,
	keys,
	enter,
	exit,
	cx = W / 2,
	cy = 575,
	rings = [],
	push = 0.03,
	children,
}) => {
	const f = useCurrentFrame();
	const {fps} = useVideoConfig();
	const a = fr(enter);
	const b = fr(exit);
	if (f < a - 2 || f > b + 1) return null;
	const t = f / FPS;
	const {r, k} = camAt(keys, t);
	const w = r[2] * k;
	const h = r[3] * k;
	const sp = spring({frame: f - a, fps, config: {damping: 15, stiffness: 120, mass: 0.9}});
	const out = interpolate(f, [b - 9, b], [0, 1], {...CLAMP, easing: IN});
	const p = interpolate(f, [a, b], [0, 1], {...CLAMP, easing: Easing.inOut(Easing.sin)});
	const blur = 14 * (1 - interpolate(f, [a, a + 12], [0, 1], {...CLAMP, easing: OUT})) + 14 * out;
	const drift = Math.sin((f - a) / 60) * 3;
	const s = (0.95 + 0.05 * sp) * (1 + push * p) * (1 - 0.03 * out);
	return (
		<div
			style={{
				position: 'absolute',
				left: cx - w / 2,
				top: cy - h / 2 + drift,
				width: w,
				height: h,
				borderRadius: 16,
				overflow: 'hidden',
				background: C.wall,
				boxShadow: SHADOW,
				opacity: Math.min(1, sp * 1.7) * (1 - out),
				transform: `translateY(${((1 - sp) * 36).toFixed(2)}px) scale(${s.toFixed(4)})`,
				filter: blur > 0.2 ? `blur(${blur.toFixed(2)}px)` : undefined,
			}}
		>
			<Footage name={name} r={r} k={k} />
			{rings.map((g, i) => (
				<RingView key={i} ring={g} r={r} k={k} />
			))}
			{children}
		</div>
	);
};

// ---------------------------------------------------------------- the beats
const APP: Rect = [236, 52, 1204, 800];
const RACK: Rect = [1048, 52, 392, 848];

// 1. Hook: the dark, orange room is fixed by one typed ask; the camera settles on the photo as it changes.
const Hook: React.FC = () => (
	<Card
		name="hook"
		enter={0}
		exit={end('hook')}
		keys={[
			{at: 0, r: APP, k: 1.1},
			{at: ft('hook', 5.7), dur: 1.0, r: [236, 52, 1204, 800], k: 1.12},
		]}
	/>
);

// 2. Sentence card.
const Card1: React.FC = () => {
	const [a, b] = TL.card1.map(fr);
	return (
		<AbsoluteFill style={{alignItems: 'center', justifyContent: 'center'}}>
			<Words lines={['Ask for a look.', 'Get the *controls *for *it.']} starts={[a + 4, a + 18]} end={b} size={140} stagger={3} />
		</AbsoluteFill>
	);
};

// 3. The recorded 90s film look streams in; then the camera pushes onto the Grain knob while it is turned.
const drag1 = ft('film1', 5.19);
const Film1: React.FC = () => (
	<Card
		name="film1"
		enter={B('film1').at}
		exit={end('film1')}
		keys={[
			{at: 0, r: [236, 52, 1204, 848], k: 1.04},
			{at: drag1 - 0.9, dur: 0.9, r: [540, 300, 900, 600], k: 1.45},
		]}
	/>
);

// 4. The program: the rack as OpenUI Lang, $state lines visible.
const Program: React.FC = () => (
	<Card
		name="program"
		enter={B('program').at}
		exit={end('program')}
		cx={W / 2}
		cy={590}
		keys={[
			{at: 0, r: [1048, 80, 392, 420], k: 2.05},
			{at: B('program').at + 2.4, dur: 1.4, r: [1048, 340, 392, 420], k: 2.05},
		]}
		push={0.02}
	/>
);

// 5. Follow-up "less grain, warmer": only Temperature and Grain change; they get the spotlight.
const followed = ft('follow', 26.0);
const Follow: React.FC = () => (
	<Card
		name="follow"
		enter={B('follow').at}
		exit={end('follow')}
		keys={[
			{at: 0, r: [236, 52, 1204, 848], k: 1.04},
			{at: ft('follow', 24.9), dur: 0.9, r: [900, 430, 540, 470], k: 1.85},
		]}
		rings={[
			{at: followed, until: end('follow') - 0.2, rect: [1080, 590, 329, 46], label: 'Changed', dim: 0.3},
			{at: followed + 0.1, until: end('follow') - 0.2, rect: [1112, 762, 104, 76], dim: 0},
		]}
	/>
);

// 6. Two looks, two racks: the film rack and the live teal rack side by side, same parts.
const Racks: React.FC = () => (
	<>
		<Card name="rackA" enter={B('rackA').at} exit={end('rackA')} cx={W / 2 - 300} cy={622} keys={[{at: 0, r: RACK, k: 1.0}]} push={0.02} />
		<Card name="rackB" enter={B('rackB').at + 0.15} exit={end('rackB')} cx={W / 2 + 300} cy={622} keys={[{at: 0, r: RACK, k: 1.0}]} push={0.02} />
	</>
);
const RackLabels: React.FC = () => {
	const f = useCurrentFrame();
	const a = fr(B('rackA').at + 0.5);
	const b = fr(end('rackA'));
	if (f < a - 2 || f > b + 2) return null;
	const st = blurInOut(f, a, b, {blur: 8, rise: 0});
	const label = (x: number, t: string) => (
		<div style={{position: 'absolute', left: x - 220, width: 440, top: 130, textAlign: 'center', fontFamily: BODY, fontWeight: 500, fontSize: 22, color: C.soft, ...st}}>{t}</div>
	);
	return (
		<>
			{label(W / 2 - 300, '“make it look like a 90s film photo”')}
			{label(W / 2 + 300, '“cinematic and moody, teal shadows”')}
		</>
	);
};

// 7. Before / after: dragged across the photo.
const Wipe: React.FC = () => (
	<Card
		name="wipe"
		enter={B('wipe').at}
		exit={end('wipe')}
		keys={[
			{at: 0, r: APP, k: 1.1},
			{at: B('wipe').at + 0.6, dur: 1.2, r: [236, 52, 812, 560], k: 1.55},
		]}
	/>
);

// 8. Save as a look, then a batch of four photos.
const batchReady = ft('batch', 32.8);
const Batch: React.FC = () => (
	<Card
		name="batch"
		enter={B('batch').at}
		exit={end('batch')}
		keys={[
			{at: 0, r: APP, k: 1.1},
			{at: batchReady - 0.3, dur: 1.0, r: [280, 280, 880, 340], k: 1.75},
		]}
	/>
);

// 9. Phone: a recorded look streams into the bottom sheet, the sheet opens, a knob turns.
const Phone: React.FC = () => {
	const f = useCurrentFrame();
	const {fps} = useVideoConfig();
	const a = fr(B('phone').at);
	const b = fr(end('phone'));
	if (f < a - 2 || f > b + 1) return null;
	const k = 450 / 390;
	const sw = 450;
	const sh = Math.round(844 * k);
	const sp = spring({frame: f - a, fps, config: {damping: 16, stiffness: 110, mass: 1}});
	const out = interpolate(f, [b - 10, b], [0, 1], {...CLAMP, easing: IN});
	const blur = 14 * (1 - interpolate(f, [a, a + 12], [0, 1], {...CLAMP, easing: OUT})) + 14 * out;
	const bez = 12;
	return (
		<>
			<div
				style={{
					position: 'absolute',
					left: 1270 - sw / 2 - bez,
					top: 548 - sh / 2 - bez + Math.sin((f - a) / 60) * 3,
					width: sw + bez * 2,
					height: sh + bez * 2,
					borderRadius: 64,
					background: '#050404',
					boxShadow: '0 0 0 2px rgba(255,255,255,0.14), 0 30px 80px rgba(0,0,0,0.6), 0 0 120px rgba(232,67,44,0.1)',
					opacity: Math.min(1, sp * 1.6) * (1 - out),
					transform: `translateY(${((1 - sp) * 60).toFixed(2)}px) scale(${(0.96 + 0.04 * sp).toFixed(4)})`,
					filter: blur > 0.2 ? `blur(${blur.toFixed(2)}px)` : undefined,
				}}
			>
				<div style={{position: 'absolute', left: bez, top: bez, width: sw, height: sh, borderRadius: 52, overflow: 'hidden', background: C.wall}}>
					<Footage name="phone" r={[0, 0, 390, 844]} k={k} />
				</div>
			</div>
			<div style={{position: 'absolute', left: 200, top: 390}}>
				<Words lines={['On a phone,', 'the rack is a *sheet.']} starts={[a + 14, a + 36]} end={b} size={112} align="left" stagger={4} />
			</div>
		</>
	);
};

// 10. Export: the "developing" reveal, with the privacy line.
const Export: React.FC = () => <Card name="export" enter={B('export').at} exit={end('export')} keys={[{at: 0, r: APP, k: 1.1}]} />;

// 11. End card.
const End: React.FC = () => {
	const f = useCurrentFrame();
	const [a, b] = TL.end.map(fr);
	const line = interpolate(f, [a + 16, a + 42], [0, 1], {...CLAMP, easing: OUT});
	const fade = interpolate(f, [b - 16, b], [0, 1], {...CLAMP, easing: IN});
	return (
		<AbsoluteFill style={{alignItems: 'center', justifyContent: 'center', opacity: 1 - fade}}>
			<div style={{display: 'flex', flexDirection: 'column', alignItems: 'center', marginTop: -10}}>
				<Words lines={['Darkroom']} starts={[a + 4]} end={b + 30} size={230} weight={700} stagger={3} />
				<div style={{height: 6, width: 560 * line, background: C.safe, borderRadius: 3, marginTop: 4, boxShadow: '0 0 24px rgba(232,67,44,0.8)'}} />
				<div style={{marginTop: 38}}>
					<Words lines={['Ask for a look. Get the controls for it.']} starts={[a + 20]} end={b + 30} size={50} weight={500} font={BODY} stagger={2} />
				</div>
				<div style={{marginTop: 50, display: 'flex', gap: 26, alignItems: 'center', fontFamily: BODY, fontWeight: 500, fontSize: 30, color: C.soft, ...blurInOut(f, a + 40, b + 30, {blur: 10})}}>
					<span>Built with OpenUI</span>
					<span style={{width: 6, height: 6, borderRadius: 3, background: C.safe}} />
					<span>Photos stay in your browser</span>
				</div>
				<div style={{marginTop: 34, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, ...blurInOut(f, a + 52, b + 30, {blur: 10})}}>
					<span style={{fontFamily: BODY, fontWeight: 600, fontSize: 34, color: C.safe}}>{TL_URL}</span>
					<span style={{fontFamily: BODY, fontWeight: 500, fontSize: 26, color: C.muted}}>github.com/kelsies195c/darkroom</span>
				</div>
			</div>
		</AbsoluteFill>
	);
};
// Live URL: a placeholder until the deployment exists.
const TL_URL = (TL as {url?: string}).url ?? 'master.d1irw2e58xkecg.amplifyapp.com';

// ---------------------------------------------------------------- the film
const between = (f: number, a: number, b: number) => f >= fr(a) - 2 && f <= fr(b) + 2;
export const Story: React.FC = () => {
	useFonts();
	const f = useCurrentFrame();
	return (
		<AbsoluteFill style={{background: C.ink}}>
			<Backdrop />
			{between(f, 0, end('hook')) ? <Hook /> : null}
			{between(f, TL.card1[0], TL.card1[1]) ? <Card1 /> : null}
			<Film1 />
			<Program />
			<Follow />
			<Racks />
			<RackLabels />
			<Wipe />
			<Batch />
			<Phone />
			<Export />
			{f >= fr(TL.end[0]) - 2 ? <End /> : null}

			<Caption text="Ask in plain words. The photo changes *first." a={0.3} b={end('hook') - 0.1} />
			<Caption text="A rack made for this look" a={B('film1').at + 0.1} b={drag1 - 0.6} />
			<Caption text="Turning a knob: *0 *model *calls" a={drag1 - 0.4} b={end('film1') - 0.05} />
			<Caption text="The rack is an *OpenUI *Lang program, bound by *$state" a={B('program').at + 0.1} b={end('program') - 0.05} />
			<Caption text="“less grain, warmer”: only *two *values *change" a={B('follow').at + 0.1} b={end('follow') - 0.05} />
			<Caption text="Another look, *another *rack, same parts" a={B('rackA').at + 0.1} b={end('rackA') - 0.05} />
			<Caption text="Before and after, by dragging the photo" a={B('wipe').at + 0.1} b={end('wipe') - 0.05} />
			<Caption text="Save the look. Batch it: *0 *model *calls" a={B('batch').at + 0.1} b={end('batch') - 0.05} />
			<Caption text="Your photo *never *leaves *the *browser" a={B('export').at + 0.1} b={end('export') - 0.05} />

			<Calls a={0.5} b={end('hook') - 0.1} steps={ledger('hook', 0)} note="live model" />
			<Calls a={B('film1').at + 0.2} b={end('program') - 0.1} steps={[[0, 0]]} note="recorded look, knobs live" />
			<Calls a={B('follow').at + 0.2} b={end('follow') - 0.1} steps={ledger('follow', 20)} note="live follow-up" />
			<Calls a={B('rackA').at + 0.2} b={end('wipe') - 0.1} steps={ledger('rackB', 0)} note="live model, teal look" />
			<Calls a={B('batch').at + 0.2} b={end('batch') - 0.1} steps={[[0, 0]]} note="saved look, 4 photos" />
			<Calls a={B('phone').at + 0.2} b={end('phone') - 0.1} steps={ledger('phone', 0)} note="recorded look" />

			<Tag text="Live model, real speed. The model wait is cut." a={0.4} b={end('hook')} dot="#5fc28a" />
			<Tag text="Replay of a recorded model reply, at its real timing" a={B('film1').at + 0.2} b={end('program')} />
			<Tag text="Typed follow-up, live model, real speed" a={B('follow').at + 0.2} b={end('follow')} dot="#5fc28a" />
			<Tag text="Left: the recorded look above. Right: a live ask on another photo." a={B('rackA').at + 0.2} b={end('rackA')} dot="#5fc28a" />
			<Tag text="Real drag, real speed" a={B('wipe').at + 0.2} b={end('wipe')} dot="#5fc28a" />
			<Tag text="Applied from the saved program and values, in the browser" a={B('batch').at + 0.2} b={end('batch')} dot="#5fc28a" />
			<Tag text="390 px phone. Replay of a recorded model reply." a={B('phone').at + 0.3} b={end('phone')} />
			<Tag text="Full-size export, rendered in the browser" a={B('export').at + 0.2} b={end('export')} dot="#5fc28a" />
		</AbsoluteFill>
	);
};
