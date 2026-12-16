// Public admin route, sibling of approve.tsx: the DECLINE link in the support
// email opens the same review page, with both buttons. The reviewer-facing
// action is "decline"; it maps to the existing 'rejected' claim_status enum
// value (migration 076).
import { ClaimReview } from '../../../../components/ui/ClaimReview'

export default function DeclineClaim() {
  return <ClaimReview />
}
