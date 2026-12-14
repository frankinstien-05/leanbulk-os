'use client';

import { ErrorScreen, classifyError } from '@/components/swiss/ErrorScreen';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body>
        <ErrorScreen
          category={classifyError(error)}
          message={error.message || 'A critical global error occurred.'}
          onRetry={reset}
        />
      </body>
    </html>
  );
}
