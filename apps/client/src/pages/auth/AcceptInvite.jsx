import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useLocation, useNavigate } from 'react-router-dom';
import { Link2Off } from 'lucide-react';
import { z } from 'zod';
import { ROLE_LABELS, nameSchema } from '@factoryflow/shared';
import { Button, EmptyState, Form, Skeleton, TextField } from '../../components/ui';
import { errorMessage, useAcceptInviteMutation, useGetInviteQuery } from '../../store/api.js';
import { homeFor } from '../../auth/access.js';
import { AuthCard, FormError } from './AuthLayout.jsx';
import { PASSWORD_HINT, newPasswordSchema, tokenFromSearch } from './passwordForm.js';

const schema = z.intersection(z.object({ name: nameSchema }), newPasswordSchema);

function InvalidInvite({ message }) {
  return (
    <AuthCard title="Invite not valid">
      <EmptyState
        icon={Link2Off}
        title="This invite link cannot be used"
        description={
          message ?? 'It may have expired or already been used. Ask your admin to resend it.'
        }
      />
    </AuthCard>
  );
}

export default function AcceptInvite() {
  const token = tokenFromSearch(useLocation().search);
  const navigate = useNavigate();
  const invite = useGetInviteQuery(token, { skip: !token });
  const [accept, { error, isLoading }] = useAcceptInviteMutation();
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { name: '', password: '', confirm: '' },
  });
  const { reset } = form;
  useEffect(() => {
    if (invite.data) reset({ name: invite.data.name, password: '', confirm: '' });
  }, [invite.data, reset]);

  if (!token)
    return <InvalidInvite message="This link is incomplete. Open it from your email again." />;
  if (invite.isLoading) {
    return (
      <div role="status" aria-label="Checking your invite" className="space-y-3">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (invite.error) return <InvalidInvite message={errorMessage(invite.error)} />;

  const { email, role, plantName } = invite.data;
  async function onSubmit({ name, password }) {
    const result = await accept({ token, password, name });
    if (result.data) navigate(homeFor(result.data.user.role), { replace: true });
  }

  return (
    <AuthCard
      title="Join FactoryFlow"
      lead={`You were invited as ${ROLE_LABELS[role]}${plantName ? ` at ${plantName}` : ''}. Choose a password to finish.`}
    >
      <Form form={form} onSubmit={onSubmit} aria-label="Accept invite">
        <FormError>{errorMessage(error)}</FormError>
        <div className="space-y-1.5">
          <p className="text-sm font-medium">Email</p>
          <p className="font-mono text-sm text-muted">{email}</p>
        </div>
        <TextField name="name" label="Your name" autoComplete="name" required />
        <TextField
          name="password"
          label="Password"
          type="password"
          autoComplete="new-password"
          hint={PASSWORD_HINT}
          required
        />
        <TextField
          name="confirm"
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          required
        />
        <Button type="submit" className="w-full" loading={isLoading}>
          Create account and sign in
        </Button>
      </Form>
    </AuthCard>
  );
}
