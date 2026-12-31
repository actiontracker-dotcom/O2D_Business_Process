import ActionWorkflowClient from '@/components/email/ActionWorkflowClient';

export const dynamic = 'force-dynamic';

export default function EmailActionPage({ params }) {
  return <ActionWorkflowClient token={params.token} />;
}
