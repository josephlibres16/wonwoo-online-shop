import { useToast } from '../../components/ui';

/** "Copy" link next to an account number or amount (checkout mockup). */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const toast = useToast();
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      toast(`${label} copied`);
    } catch {
      toast(`Could not copy. Select the ${label.toLowerCase()} and copy it yourself.`, 'error');
    }
  }
  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={`Copy ${label.toLowerCase()}`}
      className="ml-2 align-middle text-sm font-bold tracking-normal text-primary hover:underline"
    >
      Copy
    </button>
  );
}
