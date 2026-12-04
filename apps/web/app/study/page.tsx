// How the model is checked (R10): the mechanism study, from the snapshot the study script writes
// (apps/keeper/scripts/study.ts) and the controller commits after each night. A static page: the
// JSON is imported at build, so a render reaches no RPC and no DB; the schema check
// fails the build on a bad snapshot.
import { StudySnapshotSchema } from '@horagon/sdk/study'
import type { Metadata } from 'next'
import { STUDY_TITLE, StudyView } from '../../components/study-view'
import snapshot from '../../content/study.json'
import { fullTitle, SITE_NAME } from '../../lib/meta'

const DESCRIPTION =
  "Horagon's pre-game model is written on chain before every game. Here it is scored against the results."

// The share image is this folder's own (opengraph-image.tsx, twitter-image.tsx).
export const metadata: Metadata = {
  title: STUDY_TITLE,
  description: DESCRIPTION,
  openGraph: {
    title: fullTitle(STUDY_TITLE),
    description: DESCRIPTION,
    type: 'website',
    siteName: SITE_NAME,
  },
  twitter: {
    title: fullTitle(STUDY_TITLE),
    description: DESCRIPTION,
    card: 'summary_large_image',
  },
}

const study = StudySnapshotSchema.parse(snapshot)

export default function StudyPage() {
  return <StudyView snapshot={study} />
}
