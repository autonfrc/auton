import { ModalBody, ModalSheet } from './ModalSheet'
import { ModalBtn } from './ModalBtn'

// A delete confirmation: the shared ModalSheet with a ghost CANCEL and a DELETE
// that reddens only on hover. The body defaults to "This cannot be undone.".
export function DeleteConfirmModal({ visible, title, body = 'This cannot be undone.', busy, error, onConfirm, onCancel }: {
  visible: boolean
  title: string
  body?: string
  /** True while the delete is in flight: both buttons go inert, DELETE shows a spinner. */
  busy?: boolean
  /** A failed delete, shown above the buttons so the user sees why it did not go through. */
  error?: string | null
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <ModalSheet
      visible={visible}
      onClose={onCancel}
      busy={busy}
      title={title}
      error={error}
      footer={(
        <>
          <ModalBtn label="CANCEL" variant="secondary" onPress={onCancel} disabled={busy} />
          <ModalBtn label="DELETE" variant="destructive" onPress={onConfirm} loading={busy} />
        </>
      )}
    >
      <ModalBody>{body}</ModalBody>
    </ModalSheet>
  )
}
