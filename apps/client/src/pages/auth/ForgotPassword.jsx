import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { forgotPasswordSchema } from '@factoryflow/shared';
import { Button, EmptyState, Form, TextField } from '../../components/ui';
import { errorMessage, useForgotPasswordMutation } from '../../store/api.js';
import { AuthCard, FormError } from './AuthLayout.jsx';

const backToLogin = (
  <Link to="/login" className="underline underline-offset-4 hover:text-text">
    Back to sign in
  </Link>
);

export default function ForgotPassword() {
  const [request, { error, isLoading, isSuccess, originalArgs }] = useForgotPasswordMutation();
  const form = useForm({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: '' },
  });

  if (isSuccess) {
    return (
      <AuthCard title="Check your email" footer={backToLogin}>
        <EmptyState
          icon={MailCheck}
          title="If that account exists, a link is on its way"
          description={`We sent a reset link to ${originalArgs.email}. It works once and expires in an hour.`}
        />
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Reset your password"
      lead="Enter your email and we will send you a link to choose a new password."
      footer={backToLogin}
    >
      <Form form={form} onSubmit={(values) => request(values)} aria-label="Reset password">
        <FormError>{errorMessage(error)}</FormError>
        <TextField name="email" label="Email" type="email" autoComplete="username" required />
        <Button type="submit" className="w-full" loading={isLoading}>
          Send reset link
        </Button>
      </Form>
    </AuthCard>
  );
}
