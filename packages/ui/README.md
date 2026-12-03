
# Shared browser controls

The admin console uses `Button`, `Field`, `Select`, and `Notice` from `@kalakar/ui`.
Inputs and selects have explicit labels, and `Notice` exposes errors as alerts and other
feedback as status updates.

Apps bundle the controls with their own Tailwind stylesheet. Include this package's
`src` directory in Tailwind's source scan so the shared utility classes are emitted.
