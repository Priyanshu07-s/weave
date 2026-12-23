import { useMemo } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { Board } from './board/Board'
import { generateBoardId } from './board/boardId'
import './App.css'

function NewBoardRedirect() {
  const boardId = useMemo(() => generateBoardId(), [])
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