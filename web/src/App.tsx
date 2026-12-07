import { Routes, Route, Navigate } from 'react-router-dom'
import { Board } from './board/Board'
import './App.css'

function App() {
  return (
    <div className="app">
      <Routes>
        <Route path="/board/:boardId" element={<Board />} />
        <Route path="/" element={<Navigate to="/board/new" replace />} />
        <Route path="/board/new" element={<Board />} />
        <Route path="*" element={<Navigate to="/board/new" replace />} />
      </Routes>
    </div>
  )
}

export default App