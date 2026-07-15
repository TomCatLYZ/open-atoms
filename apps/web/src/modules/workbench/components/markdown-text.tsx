import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

type MarkdownTextProps = {
  text: string;
  /**
   * `payload.thinking === true` thought events (design.md §3) render with a
   * de-emphasized style -- smaller text, lower-contrast foreground -- to
   * echo the reference implementation's muted treatment of the agent's
   * "inner monologue" vs. its regular reply text (prd.md Requirements).
   */
  thinking?: boolean;
  className?: string;
};

/**
 * `react-markdown` + `remark-gfm` wrapper (design.md §8) used for `thought`
 * steps in the run timeline. Deliberately minimal: no
 * `@tailwindcss/typography` plugin, just enough utility classes so
 * paragraphs/lists/code/links read fine at the timeline's small text size.
 */
export function MarkdownText({ text, thinking = false, className }: MarkdownTextProps) {
  return (
    <div
      className={cn(
        "space-y-1.5 text-sm leading-relaxed break-words whitespace-pre-wrap",
        "[&_a]:underline [&_a]:underline-offset-2",
        "[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-xs",
        "[&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5",
        thinking ? "text-xs text-muted-foreground" : "text-foreground",
        className,
      )}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  );
}
