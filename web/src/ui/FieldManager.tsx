import { FieldsPanel } from './FieldsPanel'

interface Props {
  /** The list, folder or space whose fields are managed; null for workspace-wide fields. */
  containerId: string | null
  onClose: () => void
  editDefId?: string
}

/** The list menu's "manage fields" entry: the Fields side panel. */
export function FieldManager(props: Props) {
  return <FieldsPanel {...props} />
}
