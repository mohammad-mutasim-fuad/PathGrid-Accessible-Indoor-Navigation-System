/**
 * Checkboxes for choosing editors (super admins only). Super admins can
 * edit everything anyway, so only editor accounts are listed.
 */
export default function EditorPicker({
  editorAdmins, value, onChange, disabled = false, legend = 'Editors',
}) {
  return (
    <fieldset>
      <legend className="mb-1 font-medium text-slate-700">{legend}</legend>
      {editorAdmins.length === 0 ? (
        <p className="text-xs text-slate-500">No editor accounts yet. Add editors on the Admins page; super admins can always edit.</p>
      ) : (
        <div className="space-y-1">
          {editorAdmins.map((admin) => (
            <label key={admin.uid} className="flex items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                className="h-4 w-4 accent-blue-700"
                checked={value.includes(admin.uid)}
                disabled={disabled}
                onChange={(event) => onChange(event.target.checked
                  ? [...value, admin.uid]
                  : value.filter((uid) => uid !== admin.uid))}
              />
              <span className="break-all">{admin.email}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}
