import React from 'react';
import {Composition} from 'remotion';
import {Story, STORY_FRAMES, FPS, W, H} from './Story';
import {StoryV2, STORY_V2_FRAMES} from './StoryV2';

export const Root: React.FC = () => (
	<>
		<Composition id="story" component={Story} durationInFrames={STORY_FRAMES} fps={FPS} width={W} height={H} />
		<Composition id="story-v2" component={StoryV2} durationInFrames={STORY_V2_FRAMES} fps={FPS} width={W} height={H} />
	</>
);
