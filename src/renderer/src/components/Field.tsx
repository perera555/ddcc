export default function Field(props: {
  label: string
  type: string
  autoComplete: string
  value: string
  error?: string
  onChange: (v: string) => void
}) {
  const id = `f-${props.label.replace(/\s+/g, '-').toLowerCase()}`
  return (
    <div className="mb-3">
      <label htmlFor={id} className="mb-1 block text-sm text-slate-300">
        {props.label}
      </label>
      <input
        id={id}
        type={props.type}
        autoComplete={props.autoComplete}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        aria-invalid={!!props.error}
        className={`w-full rounded-md border bg-slate-900 px-3 py-2 text-sm outline-none focus:border-sky-500 ${
          props.error ? 'border-red-500' : 'border-slate-600'
        }`}
      />
      {props.error && <p className="mt-1 text-xs text-red-400">{props.error}</p>}
    </div>
  )
}
