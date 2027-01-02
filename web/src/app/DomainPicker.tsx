import { Select } from '../ui';
import { useDomains } from './domains';

/** Which domain the DNS and tunnel screens are about. Nothing to pick from until a domain is added. */
export function DomainPicker() {
  const { domains, selected, select } = useDomains();
  if (!domains || !selected) return null;
  return (
    <Select aria-label="Domain" value={selected.zoneId} onChange={(e) => select(e.target.value)}
      style={{ width: 'auto', minWidth: 0, maxWidth: '100%', textOverflow: 'ellipsis' }}>
      {domains.map((d) => <option key={d.zoneId} value={d.zoneId}>{d.name}</option>)}
    </Select>
  );
}
