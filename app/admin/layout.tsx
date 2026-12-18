import '../globals.css'
import FontPreloads from '@/components/FontPreloads'

export const metadata = {
  title: 'Admin | Buddhachaya',
  robots: {
    index: false,
    follow: false,
  },
}

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <body>
        <FontPreloads />
        {children}
      </body>
    </html>
  )
}
