// /verify with no market (first screen v2 §5.1, R33): "check one" on the proof line. A 307 to the
// market of the night `/` tells (latestStory: the same storyNight and story loaders, so the two
// agree), or to /limits#check with no final night to tell. Per request: the target moves as
// nights end. The Location is a path, so it never names a host.
import { latestStory } from '../../lib/server/api'
import { verifyIndexTarget } from '../../lib/server/verify-index'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(): Promise<Response> {
  const { told, story } = await latestStory()
  return new Response(null, {
    status: 307,
    headers: { Location: verifyIndexTarget(story, told), 'Cache-Control': 'no-store' },
  })
}
