import { createContext, forwardRef, useContext, useId } from 'react';
import { FormProvider, useFormContext } from 'react-hook-form';
import { cn } from '../../lib/cn.js';

const inputClass =
  'w-full rounded border bg-bg px-3 py-2 text-sm placeholder:text-muted disabled:opacity-50 aria-[invalid=true]:border-bottleneck';

const FieldIds = createContext(null);

/** <Form form={useForm(...)} onSubmit={...}>: wires React Hook Form's context to a real <form>. */
export function Form({ form, onSubmit, onInvalid, className, children, ...props }) {
  return (
    <FormProvider {...form}>
      <form
        noValidate
        onSubmit={form.handleSubmit(onSubmit, onInvalid)}
        className={cn('space-y-4', className)}
        {...props}
      >
        {children}
      </form>
    </FormProvider>
  );
}

/** Label + hint + error shell. Controls inside read ids from context via useFieldIds. */
export function FormField({ label, hint, error, required, children, className }) {
  const id = useId();
  const ids = {
    id,
    hintId: hint ? `${id}-hint` : undefined,
    errorId: error ? `${id}-error` : undefined,
  };
  return (
    <FieldIds.Provider value={ids}>
      <div className={cn('space-y-1.5', className)}>
        <label htmlFor={id} className="block text-sm font-medium">
          {label}
          {required && <span aria-hidden="true"> *</span>}
        </label>
        {children}
        {hint && (
          <p id={ids.hintId} className="text-2xs text-muted">
            {hint}
          </p>
        )}
        {error && (
          <p
            id={ids.errorId}
            role="alert"
            className="border-l-2 border-bottleneck pl-2 text-2xs font-medium"
          >
            {error}
          </p>
        )}
      </div>
    </FieldIds.Provider>
  );
}

function useFieldIds() {
  const ids = useContext(FieldIds);
  if (!ids) throw new Error('Field controls must be rendered inside <FormField>');
  return {
    id: ids.id,
    'aria-describedby': [ids.hintId, ids.errorId].filter(Boolean).join(' ') || undefined,
  };
}

// forwardRef: React Hook Form's register() returns a ref that must reach the DOM control.
const Control = forwardRef(function Control(
  { as: Tag, invalid, className, children, ...props },
  ref,
) {
  const ids = useFieldIds();
  return (
    <Tag
      ref={ref}
      {...ids}
      aria-invalid={invalid || undefined}
      className={cn(inputClass, className)}
      {...props}
    >
      {children}
    </Tag>
  );
});

function RegisteredField({ name, label, hint, required, children }) {
  const {
    formState: { errors },
  } = useFormContext();
  const message = name.split('.').reduce((node, key) => node?.[key], errors)?.message;
  return (
    <FormField label={label} hint={hint} required={required} error={message}>
      {children(Boolean(message))}
    </FormField>
  );
}

/** Text-like input registered with the surrounding <Form>. */
export function TextField({ name, label, hint, required, type = 'text', ...props }) {
  const { register } = useFormContext();
  return (
    <RegisteredField name={name} label={label} hint={hint} required={required}>
      {(invalid) => (
        <Control as="input" type={type} invalid={invalid} {...register(name)} {...props} />
      )}
    </RegisteredField>
  );
}

export function TextareaField({ name, label, hint, required, rows = 3, ...props }) {
  const { register } = useFormContext();
  return (
    <RegisteredField name={name} label={label} hint={hint} required={required}>
      {(invalid) => (
        <Control as="textarea" rows={rows} invalid={invalid} {...register(name)} {...props} />
      )}
    </RegisteredField>
  );
}

/** options: [{ value, label }] */
export function SelectField({ name, label, hint, required, options, placeholder, ...props }) {
  const { register } = useFormContext();
  return (
    <RegisteredField name={name} label={label} hint={hint} required={required}>
      {(invalid) => (
        <Control as="select" invalid={invalid} {...register(name)} {...props}>
          {placeholder && <option value="">{placeholder}</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Control>
      )}
    </RegisteredField>
  );
}

/** Checkbox registered with the surrounding <Form>; the label sits to the right. */
export function CheckboxField({ name, label, hint, ...props }) {
  const { register } = useFormContext();
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="flex items-start gap-2">
      <input
        id={id}
        type="checkbox"
        aria-describedby={hintId}
        className="mt-0.5 h-4 w-4 shrink-0 accent-[rgb(var(--text))] disabled:opacity-50"
        {...register(name)}
        {...props}
      />
      <div>
        <label htmlFor={id} className="text-sm">
          {label}
        </label>
        {hint && (
          <p id={hintId} className="text-2xs text-muted">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}
