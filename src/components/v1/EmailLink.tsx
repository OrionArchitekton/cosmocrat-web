'use client';

import { useEffect, useState, type ReactNode } from 'react';

interface EmailLinkProps {
  user: string;
  domain: string;
  className?: string;
  children?: ReactNode;
}

/**
 * Renders email addresses post-hydration so Cloudflare Scrape Shield email
 * obfuscation cannot rewrite SSR HTML and trigger React hydration mismatch #418.
 */
export default function EmailLink({ user, domain, className, children }: EmailLinkProps) {
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setHydrated(true);
  }, []);

  const fallbackLabel = `${user} [at] ${domain}`;

  if (!hydrated) {
    return (
      <span className={className} data-email-user={user} data-email-domain={domain}>
        {fallbackLabel}
        {children}
      </span>
    );
  }

  const address = `${user}@${domain}`;
  return (
    <a href={`mailto:${address}`} className={className}>
      {address}
      {children}
    </a>
  );
}
