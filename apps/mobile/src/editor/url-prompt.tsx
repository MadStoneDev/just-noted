// The "Enter URL" dialog for the editor's link and image commands.
import { TextPrompt } from "@/components/text-prompt";

export function UrlPrompt({ label, onDone }: { label: string | null; onDone: (url: string | null) => void }) {
  return (
    <TextPrompt
      title={label}
      initial="https://"
      okLabel="Add link"
      keyboardType="url"
      autoCapitalize="none"
      onDone={onDone}
    />
  );
}
