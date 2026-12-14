import { ErrorScreen } from '@/components/swiss/ErrorScreen';

export default function NotFoundPage() {
  return (
    <ErrorScreen
      category="not_found"
      message="The requested LeanBulk OS route could not be found."
      showResetCache={false}
    />
  );
}
