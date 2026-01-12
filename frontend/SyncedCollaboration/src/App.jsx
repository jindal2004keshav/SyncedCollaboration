import './App.css'
import SyncedWindow1 from './components/SyncedWindow1'
import SyncedWindow2 from './components/SyncedWindow2'
import SyncedWindow3 from './components/SyncedWindow3'
import Navbar from './components/NavBar';
import {Routes, Route, Navigate} from "react-router";
function App() {

  return (
    <div className='app'> 
    <Navbar />
    <Routes>
      <Route path="/" element={<Navigate to="/window1" />}/>
      <Route path="/window1" element={<SyncedWindow1 />}/>
      <Route path="/window2" element={<SyncedWindow2 />}/>
      <Route path="/window3" element={<SyncedWindow3 />}/>
    </Routes>
    </div>
  )
}

export default App;
