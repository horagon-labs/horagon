// /verify/<market> for an address that names no Horagon market: the read's own "no market" words,
// served with a real 404 (page.tsx calls notFound()). A record that did not answer in time is not
// missing: the page renders and the browser asks again.
import { ResultMissing } from '../../../components/result-read'

export default function VerifyNotFound() {
  return <ResultMissing kind="not-found" />
}
