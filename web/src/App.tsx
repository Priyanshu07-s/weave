import { useMemo } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { nanoid } from 'nanoid'
import { Board } from './board/Board'
import './App.css'

function NewBoardRedirect() {
  const boardId = useMemo(() => nanoid(21), [])
  return <Navigate to={`/board/${boardId}`} replace />
}

function App() {
  return (
    <div className="app">
      <Routes>
        <Route path="/" element={<NewBoardRedirect />} />
        <Route path="/board/new" element={<NewBoardRedirect />} />
        <Route path="/board/:boardId" element={<Board />} />
        <Route path="*" element={<NewBoardRedirect />} />
      </Routes>
    </div>
  )
}

export default App