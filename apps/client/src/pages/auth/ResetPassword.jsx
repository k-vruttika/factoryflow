import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useLocation } from 'react-router-dom';
import { CircleCheck, Link2Off } from 'lucide-react';
import { Button, ButtonLink, EmptyState, Form, TextField } from '../../components/ui';
import { errorMessage, useResetPasswordMutation } from '../../store/api.js';
import { AuthCard, FormError } from './AuthLayout.jsx';
import { PASSWORD_HINT, newPasswordSchema, tokenFromSearch } from './passwordForm.js';

export default function ResetPassword() {
  const token = tokenFromSearch(useLocation().search);
  const [reset, { error, isLoading, isSuccess }] = useResetPasswordMutation();
  const form = useForm({
    resolver: zodResolver(newPasswordSchema),
    defaultValues: { password: '', confirm: '' },
  });

  if (!token) {
    return (
      <AuthCard title="Reset link missing">
        <EmptyState
          icon={Link2Off}
          title="This link is incomplete"
          description="Open the link from your email again, or ask for a new one."
          action={<ButtonLink to="/forgot-password">Request a new link</ButtonLink>}
        />
      </AuthCard>
    );
  }

  if (isSuccess) {
    return (
      <AuthCard title="Password changed">
        <EmptyState
          icon={CircleCheck}
          title="You can sign in with your new password"
          description="For your security, every device that was signed in has been signed out."
          action={<ButtonLink to="/login">Sign in</ButtonLink>}
        />
      </AuthCard>
    );
  }

  const linkExpired = error?.data?.error?.code === 'INVALID_TOKEN';
  return (
    <AuthCard
      title="Choose a new password"
      footer={
        <Link to="/login" className="underline underline-offset-4 hover:text-text">
          Back to sign in
        </Link>
      }
    >
      <Form
        form={form}
        onSubmit={({ password }) => reset({ token, password })}
        aria-label="Choose a new password"
      >
        <FormError>
          {errorMessage(error)}
          {linkExpired && (
            <>
              {' '}
              <Link to="/forgot-password" className="underline underline-offset-4">
                Request a new link
              </Link>
            </>
          )}
        </FormError>
        <TextField
          name="password"
          label="New password"
          type="password"
          autoComplete="new-password"
          hint={PASSWORD_HINT}
          required
        />
        <TextField
          name="confirm"
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          required
        />
        <Button type="submit" className="w-full" loading={isLoading}>
          Change password
        </Button>
      </Form>
    </AuthCard>
  );
}
