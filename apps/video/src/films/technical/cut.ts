// The technical film's timeline, cut to its recorded voice (data/voice.json, film/timeline.ts).
import { filmTimeline } from '../../film/timeline'
import { filmSpeech } from '../../film/voice'
import type { VoiceData } from '../../voice'
import { voiceData } from '../../voice'
import { TECHNICAL } from './script'

export const techCut = (v: VoiceData = voiceData) =>
  filmTimeline(TECHNICAL, filmSpeech(TECHNICAL, v))
