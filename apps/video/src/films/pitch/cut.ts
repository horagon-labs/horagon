// The pitch's timeline, cut to its recorded voice (data/voice.json, film/timeline.ts).
import { filmTimeline } from '../../film/timeline'
import { filmSpeech } from '../../film/voice'
import type { VoiceData } from '../../voice'
import { voiceData } from '../../voice'
import { PITCH } from './script'

export const pitchCut = (v: VoiceData = voiceData) => filmTimeline(PITCH, filmSpeech(PITCH, v))
