import Markdown from "react-markdown";
import "./release-notes.css";

export default function ReleaseNotes({ content }: { content: string }) {
  return (
    <div className="release-notes">
      <Markdown
        components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}
      >
        {content}
      </Markdown>
    </div>
  );
}
