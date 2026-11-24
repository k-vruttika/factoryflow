import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useSelector } from 'react-redux';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { loginSchema } from '@factoryflow/shared';
import { Button, Form, TextField } from '../../components/ui';
import { errorMessage, useLoginMutation } from '../../store/api.js';
import { selectEndedReason } from '../../store/authSlice.js';
import { afterLoginPath } from '../../auth/access.js';
import { AuthCard, FormError } from './AuthLayout.jsx';

const ENDED = {
  reused: 'Your session was ended for security because it was used from two places. Sign in again.',
};

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const endedReason = useSelector(selectEndedReason);
  const [login, { error, isLoading }] = useLoginMutation();
  const form = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  async function onSubmit(values) {
    const result = await login(values);
    if (result.data) {
      navigate(afterLoginPath(location.state?.from, result.data.user.role), { replace: true });
    }
  }

  return (
    <AuthCard
      title="Sign in"
      lead="Production twin and bottleneck diagnosis for your plant."
      footer={<>New here? Ask your plant admin for an invite.</>}
    >
      <Form form={form} onSubmit={onSubmit} aria-label="Sign in">
        <FormError>{error ? errorMessage(error) : ENDED[endedReason]}</FormError>
        <TextField name="email" label="Email" type="email" autoComplete="username" required />
        <TextField
          name="password"
          label="Password"
          type="password"
          autoComplete="current-password"
          required
        />
        <Button type="submit" className="w-full" loading={isLoading}>
          Sign in
        </Button>
        <p className="text-center text-sm">
          <Link to="/forgot-password" className="underline underline-offset-4 hover:text-muted">
            Forgot your password?
          </Link>
        </p>
      </Form>
    </AuthCard>
  );
}
