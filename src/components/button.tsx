const STYLES = {
  primary: "bg-accent px-4 text-on-accent hover:opacity-90",
  secondary: "border border-line bg-surface px-4 hover:bg-accent-soft",
  danger: "px-3 text-danger hover:bg-danger-soft",
};

type Props = React.ComponentProps<"button"> & { look?: keyof typeof STYLES };

export function Button({ look = "secondary", type = "button", className = "", ...props }: Props) {
  return (
    <button
      type={type}
      className={`min-h-target cursor-pointer rounded-control font-medium disabled:cursor-default disabled:opacity-50 ${STYLES[look]} ${className}`}
      {...props}
    />
  );
}
