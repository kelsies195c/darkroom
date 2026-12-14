// Darkroom demo film v5: say the edit, get the editor. Each ask gets an editor built for it (one photo, three asks, three
// editors, then side by side), then how: the OpenUI Lang program and the rack it renders, then a follow-up that grows the
// editor a control, then batch.
// The app's own look (warm photo paper, ink, one safelight red). The real app (CDP screencast at 2x, never mocked up) is
// shown as cropped floating prints; each card has a camera (crop rect + zoom keys). Model and GPU waits are jump-cut,
// nothing is sped up. Timeline, call ledger and voice cues: timeline-v5.json (written by timeline-v5.py from the v3 takes).
import React from 'react';
import {AbsoluteFill, Easing, OffthreadVideo, Sequence, continueRender, delayRender, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import TL from './timeline-v5.json';

export const FPS = TL.fps;
export const W = 1920;
export const H = 1080;
export const STORY_V5_FRAMES = Math.round(TL.duration * FPS);
const fr = (s: number) => Math.round(s * FPS);
const CLAMP = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
const OUT = Easing.bezier(0.16, 1, 0.3, 1);
const IN = Easing.bezier(0.5, 0, 0.75, 0);
const INOUT = Easing.bezier(0.45, 0, 0.25, 1);

// the app's tokens (src/app/globals.css)
const C = {
	paper: '#f8f1e5',
	paper2: '#fffaf2',
	bake: '#efe4d2',
	edge: '#e3d5c0',
	edge2: '#cdb99d',
	ink: '#2b211b',
	ink2: '#5a4a3f',
	ash: '#74645a',
	safe: '#cf3a24',
	ok: '#2f8a4a',
	sun: '#f2b632',
	film: '#2a1f19',
};
const DISPLAY = '"Bricolage Grotesque", "IBM Plex Sans", sans-serif';
const BODY = '"IBM Plex Sans", sans-serif';

// ---------------------------------------------------------------- fonts
const FONTS: [string, string, FontFaceDescriptors][] = [
	['Bricolage Grotesque', 'fonts/bricolage-var.woff2', {weight: '200 800', stretch: '75% 100%'}],
	['IBM Plex Sans', 'fonts/ibmplexsans-400.woff2', {weight: '400'}],
	['IBM Plex Sans', 'fonts/ibmplexsans-500.woff2', {weight: '500'}],
	['IBM Plex Sans', 'fonts/ibmplexsans-600.woff2', {weight: '600'}],
];
let fontsLoading: Promise<void> | null = null;
const useFonts = () => {
	const [handle] = React.useState(() => delayRender('fonts'));
	React.useEffect(() => {
		fontsLoading =
			fontsLoading ??
			Promise.all(
				FONTS.map(([family, file, d]) =>
					new FontFace(family, `url(${staticFile(file)})`, d).load().then((f) => {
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
type Take = {calls: number[]; gen: [number, number | null][]};
const B = (name: BeatName) => TL.beats[name] as unknown as {at: number; take: TakeName; segs: Seg[]; crop: number[]; hold?: number};
const beatDur = (name: BeatName) => B(name).segs.reduce((n, [a, b, r]) => n + (b - a) / r, 0) + (B(name).hold ?? 0);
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
/** Seconds of source time a beat's cuts leave out (the waits). */
const cut = (n: BeatName) => {
	const s = B(n).segs;
	return s.slice(1).reduce((acc, seg, i) => acc + (seg[0] - s[i][1]), 0);
};
const take = (n: BeatName) => TL.takes[B(n).take] as unknown as Take;

/** Counter steps for a beat: the requests of its take logged before the beat stay as the base, every later one ticks. */
const ledger = (beat: BeatName): [number, number][] => {
	const first = B(beat).segs[0][0];
	const calls = take(beat).calls.slice().sort((a, b) => a - b);
	const base = calls.filter((c) => c < first).length;
	return [[0, base], ...calls.filter((c) => c >= first).map((c, i) => [ft(beat, c), base + i + 1] as [number, number])];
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

// ---------------------------------------------------------------- backdrop: warm photo paper, a faint safelight
const Backdrop: React.FC = () => {
	const f = useCurrentFrame();
	const t = f / FPS;
	const glow = 0.09 + 0.02 * Math.sin(t / 2.2);
	return (
		<AbsoluteFill style={{background: `linear-gradient(180deg, ${C.paper2} 0%, ${C.paper} 55%, ${C.bake} 100%)`}}>
			<AbsoluteFill
				style={{
					background: [
						`radial-gradient(40% 50% at ${86 + Math.sin(t / 9) * 2}% ${-8 + Math.cos(t / 8) * 2}%, rgba(207,58,36,${glow.toFixed(3)}), rgba(207,58,36,0) 70%)`,
						'radial-gradient(50% 60% at 6% 108%, rgba(242,182,50,0.08), rgba(242,182,50,0) 72%)',
						'radial-gradient(120% 90% at 50% 50%, rgba(74,50,30,0) 55%, rgba(74,50,30,0.12) 100%)',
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
	color = C.ink,
	font = DISPLAY,
	align = 'center',
	tracking = '-0.02em',
}) => {
	const f = useCurrentFrame();
	let k = 0;
	const total = lines.reduce((n, l) => n + parse(l).length, 0);
	return (
		<div style={{fontFamily: font, fontWeight: weight, fontSize: size, letterSpacing: tracking, lineHeight: 1.06, color, textAlign: align}}>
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
const Caption: React.FC<{text: string; a: number; b: number; size?: number}> = ({text, a, b, size = 56}) => {
	const f = useCurrentFrame();
	if (f < fr(a) - 2 || f > fr(b) + 2) return null;
	return (
		<div style={{position: 'absolute', left: 0, right: 0, top: 34, display: 'flex', justifyContent: 'center'}}>
			<Words lines={[text]} starts={[fr(a)]} end={fr(b)} size={size} weight={650} stagger={2} />
		</div>
	);
};

/** Small source note, bottom left. */
const Tag: React.FC<{text: string; a: number; b: number; dot?: string}> = ({text, a, b, dot = C.safe}) => {
	const f = useCurrentFrame();
	if (f < fr(a) - 2 || f > fr(b) + 2) return null;
	return (
		<div
			style={{
				position: 'absolute',
				left: 44,
				bottom: 18,
				padding: '6px 16px 6px 14px',
				borderRadius: 999,
				background: 'rgba(255,250,242,0.92)',
				border: `1px solid ${C.edge}`,
				fontFamily: BODY,
				fontWeight: 500,
				fontSize: 21,
				color: C.ink2,
				display: 'flex',
				alignItems: 'center',
				gap: 11,
				...blurInOut(f, fr(a), fr(b), {blur: 8, rise: 0, inDur: 14, outDur: 10}),
			}}
		>
			<span style={{width: 10, height: 10, borderRadius: 5, background: dot, boxShadow: `0 0 8px ${dot}`}} />
			{text}
		</div>
	);
};

/** Model-call counter, top right; `steps` are [film time, count] from the recorder's ledger. Styled like the app's own chip. */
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
				right: 40,
				top: 24,
				display: 'flex',
				alignItems: 'center',
				gap: 16,
				padding: '9px 22px 9px 20px',
				borderRadius: 14,
				background: C.ink,
				boxShadow: '0 10px 30px rgba(74,50,30,0.25)',
				...blurInOut(f, fr(a), fr(b), {blur: 8, rise: 0, inDur: 12, outDur: 10}),
			}}
		>
			<span
				style={{
					fontFamily: DISPLAY,
					fontWeight: 700,
					fontSize: 58,
					lineHeight: 1,
					minWidth: 38,
					textAlign: 'center',
					fontVariantNumeric: 'tabular-nums',
					color: C.sun,
					transform: `scale(${(1 + 0.35 * pop).toFixed(3)})`,
					textShadow: pop > 0 ? `0 0 ${(24 * pop).toFixed(1)}px rgba(242,182,50,0.95)` : undefined,
				}}
			>
				{n}
			</span>
			<div style={{display: 'flex', flexDirection: 'column'}}>
				<span style={{fontFamily: BODY, fontWeight: 600, fontSize: 18, letterSpacing: '0.12em', color: C.paper}}>MODEL CALLS</span>
				<span style={{fontFamily: BODY, fontWeight: 500, fontSize: 16, color: C.edge2}}>{note}</span>
			</div>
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

const SHADOW = '0 2px 4px rgba(74,50,30,0.10), 0 14px 30px rgba(74,50,30,0.14), 0 40px 90px rgba(74,50,30,0.20), 0 0 0 1px rgba(74,50,30,0.12)';

const Footage: React.FC<{name: BeatName; r: Rect; k: number}> = ({name, r, k}) => {
	const b = B(name);
	return (
		<Sequence from={fr(b.at)} durationInFrames={Math.max(1, fr(beatDur(name)) + 2)} layout="none">
			<OffthreadVideo
				src={staticFile(`clips/v5/${name}.mp4`)}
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
				borderRadius: 12,
				border: `3px solid ${C.safe}`,
				opacity: o,
				transform: `scale(${(1.04 - 0.04 * pin).toFixed(4)})`,
				boxShadow: `0 0 0 9999px rgba(43,33,27,${((ring.dim ?? 0.3) * o).toFixed(3)}), 0 0 26px rgba(207,58,36,${(0.45 * o).toFixed(3)})`,
			}}
		>
			{ring.label ? (
				<div style={{position: 'absolute', right: -4, top: -46, padding: '5px 14px', borderRadius: 8, background: C.safe, color: '#fff', fontFamily: BODY, fontWeight: 600, fontSize: 22, whiteSpace: 'nowrap'}}>{ring.label}</div>
			) : null}
		</div>
	);
};

/** A floating print showing a beat through a camera. */
const Card: React.FC<{name: BeatName; keys: Key[]; enter: number; exit: number; cx?: number; cy?: number; rings?: Ring[]; push?: number}> = ({name, keys, enter, exit, cx = W / 2, cy = 592, rings = [], push = 0.025}) => {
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
				background: C.paper,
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
		</div>
	);
};

/** A sentence card. */
const Sentence: React.FC<{span: number[]; lines: string[]; size?: number}> = ({span, lines, size = 132}) => {
	const f = useCurrentFrame();
	const [a, b] = span.map(fr);
	if (f < a - 2 || f > b + 2) return null;
	return (
		<AbsoluteFill style={{alignItems: 'center', justifyContent: 'center'}}>
			<Words lines={lines} starts={lines.map((_, i) => a + 4 + i * 14)} end={b} size={size} stagger={3} />
		</AbsoluteFill>
	);
};

// ---------------------------------------------------------------- the beats (camera rects in capture CSS px)
const APP: Rect = [0, 52, 1440, 790];
const RACK: Rect = [1048, 52, 392, 848];
const PHOTO: Rect = [34, 82, 980, 602];
const at = (n: BeatName) => B(n).at;

// split screen: the program's lines and the controls they became (rects from the takes' DOM)
const SPLIT_PAIRS: {code: Rect; ctl: Rect; label: string}[] = [
	{code: [1077, 568, 335, 57], ctl: [1069, 279, 351, 211], label: 'Curve'},
	{code: [1065, 264, 359, 19], ctl: [1069, 504, 351, 46], label: 'Slider'},
	{code: [1077, 625, 335, 57], ctl: [1069, 770, 351, 46], label: 'Slider'},
];
const streamed = ft('prog', 3.1);
const pairAt = (i: number) => streamed + 0.6 + i * 2.2;

/** A small label over a card. */
const Label: React.FC<{text: string; x: number; y: number; a: number; b: number; w?: number; align?: 'left' | 'center' | 'right'; size?: number}> = ({text, x, y, a, b, w = 520, align = 'center', size = 28}) => {
	const f = useCurrentFrame();
	if (f < fr(a) - 2 || f > fr(b) + 2) return null;
	return (
		<div style={{position: 'absolute', left: x - w / 2, top: y, width: w, textAlign: align, fontFamily: BODY, fontWeight: 600, fontSize: size, color: C.ink2, lineHeight: 1.25, ...blurInOut(f, fr(a), fr(b), {blur: 8, rise: 6})}}>
			{text}
		</div>
	);
};

/** One ask of the three: the photo on top, the top of its rack under it, both cut from the same take. */
const PW = 540;
const Panel: React.FC<{name: BeatName; cx: number; rack: Key[]; label: string}> = ({name, cx, rack, label}) => {
	const kp = PW / PHOTO[2];
	const hp = PHOTO[3] * kp;
	const top = 150;
	return (
		<>
			<Label text={label} x={cx} y={top - 46} a={at(name) + 0.1} b={end(name) - 0.05} w={PW} size={27} />
			<Card name={name} enter={at(name)} exit={end(name)} cx={cx} cy={top + hp / 2} keys={[{at: 0, r: PHOTO, k: kp}]} push={0} />
			<Card name={name} enter={at(name) + 0.1} exit={end(name)} cx={cx} cy={top + hp + 14 + (rack[0].r[3] * rack[0].k) / 2} keys={rack} push={0} />
		</>
	);
};
const RK = PW / 392;
const rackKeys = (y0: number, moves: [number, number][] = []): Key[] => [{at: 0, r: [1048, y0, 392, 330], k: RK}, ...moves.map(([t, y]) => ({at: t, dur: 0.9, r: [1048, y, 392, 330] as Rect, k: RK}))];

const End: React.FC = () => {
	const f = useCurrentFrame();
	const [a, b] = TL.end.map(fr);
	if (f < a - 2) return null;
	const line = interpolate(f, [a + 16, a + 42], [0, 1], {...CLAMP, easing: OUT});
	const fade = interpolate(f, [b - 16, b], [0, 1], {...CLAMP, easing: IN});
	return (
		<AbsoluteFill style={{alignItems: 'center', justifyContent: 'center', opacity: 1 - fade}}>
			<div style={{display: 'flex', flexDirection: 'column', alignItems: 'center', marginTop: -10}}>
				<Words lines={['Darkroom']} starts={[a + 4]} end={b + 30} size={220} weight={760} stagger={3} tracking="-0.035em" />
				<div style={{height: 6, width: 540 * line, background: C.safe, borderRadius: 3, marginTop: 6, boxShadow: '0 0 20px rgba(207,58,36,0.45)'}} />
				<div style={{marginTop: 36}}>
					<Words lines={['Say the edit. Get the *editor.']} starts={[a + 20]} end={b + 30} size={48} weight={500} font={BODY} stagger={2} color={C.ink2} tracking="0" />
				</div>
				<div style={{marginTop: 46, display: 'flex', gap: 24, alignItems: 'center', fontFamily: BODY, fontWeight: 500, fontSize: 29, color: C.ink2, ...blurInOut(f, a + 40, b + 30, {blur: 10})}}>
					<span>Built with OpenUI</span>
				</div>
				<div style={{marginTop: 34, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, ...blurInOut(f, a + 52, b + 30, {blur: 10})}}>
					<span style={{fontFamily: BODY, fontWeight: 600, fontSize: 34, color: C.ink}}>master.d1irw2e58xkecg.amplifyapp.com</span>
					<span style={{fontFamily: BODY, fontWeight: 500, fontSize: 28, color: C.ash}}>github.com/kelsies195c/darkroom</span>
				</div>
			</div>
		</AbsoluteFill>
	);
};

// ---------------------------------------------------------------- the film
const between = (f: number, a: number, b: number) => f >= fr(a) - 2 && f <= fr(b) + 2;
const vigShown = ft('follow', 11.3);
export const StoryV5: React.FC = () => {
	useFonts();
	const f = useCurrentFrame();
	const SK = 920 / 848;
	return (
		<AbsoluteFill style={{background: C.paper}}>
			<Backdrop />
			{between(f, 0, end('hook')) ? (
				<Card name="hook" enter={0} exit={end('hook')} keys={[{at: 0, r: [10, 70, 1030, 730], k: 1.17}, {at: ft('hook', 5.5), dur: 0.7, r: APP, k: 1.08}, {at: ft('hook', 6.4), dur: 1.0, r: [0, 56, 1440, 730], k: 1.15}]} />
			) : null}
			<Sentence span={TL.card1} lines={['OpenUI builds an editor', 'just for *that *edit.']} size={120} />

			<Card name="p90" enter={at('p90')} exit={end('p90')} keys={[{at: 0, r: APP, k: 1.08}, {at: ft('p90', 2.7), dur: 0.9, r: [1048, 52, 392, 560], k: 1.5}]} />
			<Card name="prm" enter={at('prm')} exit={end('prm')} keys={[{at: 0, r: APP, k: 1.08}, {at: ft('prm', 40.6), dur: 0.8, r: [1048, 52, 392, 560], k: 1.5}, {at: ft('prm', 42.9), dur: 0.7, r: [20, 60, 1020, 720], k: 1.18}]} />
			<Card name="psky" enter={at('psky')} exit={end('psky')} keys={[{at: 0, r: APP, k: 1.08}, {at: ft('psky', 46.4), dur: 0.8, r: [1048, 200, 392, 520], k: 1.55}]} />
			<Panel name="t90" cx={370} label="“make it look like a 90s film photo”" rack={rackKeys(52)} />
			<Panel name="trm" cx={960} label="“remove the tourists”" rack={rackKeys(52)} />
			<Panel name="tsky" cx={1550} label="“replace the sky with a sunset”" rack={rackKeys(336)} />

			<Card name="prog" enter={at('prog')} exit={end('prog')} cx={700} cy={590} keys={[{at: 0, r: RACK, k: SK}]} push={0}
				rings={SPLIT_PAIRS.map((p, i) => ({at: pairAt(i), until: pairAt(i) + 2.0, rect: p.code, dim: 0.35}))} />
			<Card name="ctl" enter={at('ctl') + 0.1} exit={end('ctl')} cx={1220} cy={590} keys={[{at: 0, r: RACK, k: SK}]} push={0}
				rings={SPLIT_PAIRS.map((p, i) => ({at: pairAt(i), until: pairAt(i) + 2.0, rect: p.ctl, label: p.label, dim: 0.35}))} />
			<Label text="OpenUI Lang, as the model streams it" x={260} y={470} w={360} a={at('prog') + 0.3} b={end('prog') - 0.1} align="right" size={34} />
			<Label text="The editor it renders, at the same moment" x={1660} y={470} w={360} a={at('ctl') + 0.3} b={end('ctl') - 0.1} align="left" size={34} />

			<Card name="follow" enter={at('follow')} exit={end('follow')} keys={[{at: 0, r: APP, k: 1.08}, {at: ft('follow', 8.4), dur: 1.0, r: [380, 52, 1060, 848], k: 1.06}]}
				rings={[{at: vigShown + 0.2, until: end('follow') - 0.2, rect: [1200, 681, 90, 126], label: 'New control', dim: 0.25}]} />
			<Card name="batch" enter={at('batch')} exit={end('batch')} keys={[{at: 0, r: APP, k: 1.08}, {at: ft('batch', 44.4), dur: 1.0, r: [270, 270, 900, 360], k: 1.75}]} />
			<End />

			<Caption text="Say the *edit." a={0.3} b={end('hook') - 0.1} size={64} />
			<Caption text="“90s film” → a *film *editor: curve, grain, fade" a={at('p90') + 0.1} b={end('p90') - 0.05} />
			<Caption text="“remove the tourists” → a *remover: people chips, a brush" a={at('prm') + 0.1} b={end('prm') - 0.05} size={50} />
			<Caption text="“sunset sky” → a *sky *picker: four versions" a={at('psky') + 0.1} b={end('psky') - 0.05} />
			<Caption text="Three edits. Three editors. None existed *before *you *asked." a={at('t90') + 0.05} b={end('t90') - 0.05} size={52} />
			<Caption text="The model writes each editor in *OpenUI *Lang" a={at('prog') + 0.1} b={end('prog') - 0.05} />
			<Caption text="Missing a control? Ask, and the editor *grows *one" a={at('follow') + 0.1} b={end('follow') - 0.05} />
			<Caption text="Save the look, reuse it: *0 *model *calls" a={at('batch') + 0.1} b={end('batch') - 0.05} />

			<Calls a={0.5} b={end('hook') - 0.1} steps={ledger('hook')} note="live model" />
			<Calls a={at('p90') + 0.2} b={end('p90') - 0.1} steps={[[0, 0]]} note="recorded reply" />
			<Calls a={at('prm') + 0.2} b={end('prm') - 0.1} steps={ledger('prm')} note="live model" />
			<Calls a={at('psky') + 0.2} b={end('psky') - 0.1} steps={ledger('psky')} note="live model" />
			<Calls a={at('prog') + 0.2} b={end('prog') - 0.1} steps={[[0, 0]]} note="recorded reply" />
			<Calls a={at('follow') + 0.2} b={end('follow') - 0.1} steps={ledger('follow')} note="live model" />
			<Calls a={at('batch') + 0.2} b={end('batch') - 0.1} steps={ledger('batch')} note="saved look, 4 photos" />

			<Tag text="Live model, real speed. The model wait is cut." a={0.4} b={end('hook')} dot={C.ok} />
			<Tag text="A recorded model reply; the knob is turned live" a={at('p90') + 0.2} b={end('p90')} />
			<Tag text={`Live model. Removed by FLUX.2 klein on a local GPU, ${Math.round(cut('prm'))} s of waiting cut`} a={at('prm') + 0.2} b={end('prm')} dot={C.sun} />
			<Tag text={`Live model. Filled by FLUX.2 klein on a local GPU, ${Math.round(cut('psky'))} s of waiting cut`} a={at('psky') + 0.2} b={end('psky')} dot={C.sun} />
			<Tag text="The three takes, side by side; the middle one holds its last frame" a={at('t90') + 0.1} b={end('t90')} />
			<Tag text="One recorded model reply at its real timing: the Program tab and the Controls tab, two takes side by side" a={at('prog') + 0.2} b={end('prog')} />
			<Tag text="Live model, real speed, no cuts" a={at('follow') + 0.2} b={end('follow')} dot={C.ok} />
			<Tag text="Applied from the saved program and values, in the browser" a={at('batch') + 0.2} b={end('batch')} dot={C.ok} />
		</AbsoluteFill>
	);
};
