interface TutoExternalLinkProps {
  href: string;
  /** Inherited when used through i18next <Trans> — the link text. */
  children?: React.ReactNode;
}

/** Same as TutoLink, for a page or a file outside Movix. */
const TutoExternalLink: React.FC<TutoExternalLinkProps> = ({ href, children }) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className="font-medium text-indigo-400 hover:text-indigo-300 underline underline-offset-2 decoration-indigo-500/40 hover:decoration-indigo-400"
  >
    {children}
  </a>
);

export default TutoExternalLink;
