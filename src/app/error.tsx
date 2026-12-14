'use client';

import { useEffect } from 'react';
import { ErrorScreen, classifyError } from '@/components/swiss/ErrorScreen';

export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('LeanBulk RootError:', error);
  }, [error]);

  return (
    <ErrorScreen
      category={classifyError(error)}
      message={error.message || 'An unexpected application error occurred.'}
      onRetry={reset}
    />
  );
}
