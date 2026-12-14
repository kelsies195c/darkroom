import React from 'react';
import {Composition} from 'remotion';
import {Story, STORY_FRAMES, FPS, W, H} from './Story';
import {StoryV2, STORY_V2_FRAMES} from './StoryV2';
import {StoryV3, STORY_V3_FRAMES} from './StoryV3';
import {StoryV4, STORY_V4_FRAMES} from './StoryV4';
import {StoryV5, STORY_V5_FRAMES} from './StoryV5';

export const Root: React.FC = () => (
	<>
		<Composition id="story" component={Story} durationInFrames={STORY_FRAMES} fps={FPS} width={W} height={H} />
		<Composition id="story-v2" component={StoryV2} durationInFrames={STORY_V2_FRAMES} fps={FPS} width={W} height={H} />
		<Composition id="story-v3" component={StoryV3} durationInFrames={STORY_V3_FRAMES} fps={FPS} width={W} height={H} />
		<Composition id="story-v4" component={StoryV4} durationInFrames={STORY_V4_FRAMES} fps={FPS} width={W} height={H} />
		<Composition id="story-v5" component={StoryV5} durationInFrames={STORY_V5_FRAMES} fps={FPS} width={W} height={H} />
	</>
);
