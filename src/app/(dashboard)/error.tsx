'use client';

import { ErrorScreen, classifyError } from '@/components/swiss/ErrorScreen';

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ErrorScreen
      category={classifyError(error)}
      message={error.message || 'Dashboard view failed to render.'}
      onRetry={reset}
    />
  );
}
