import React from 'react'
import { Outlet } from 'react-router-dom'
import { Toaster } from 'sonner'
import { ModalProvider } from '@/context/ModalContext'
//import { router } from '@/router'

/*export function App() {
  return (
    <ModalProvider>
      <RouterProvider router={router} />
      <Toaster position="top-right" richColors />
    </ModalProvider>
  )
}*/

export function App() {
  return (
    <ModalProvider>
      <Outlet />
      <Toaster position="top-right" richColors />
    </ModalProvider>
  )
}

