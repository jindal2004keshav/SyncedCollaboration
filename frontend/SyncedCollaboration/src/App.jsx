import './App.css'
import SyncedWindow1 from './components/SyncedWindow1';
import SyncedWindow2 from './components/SyncedWindow2';
import SyncedWindow3 from './components/SyncedWindow3';
import Login from './components/Login';
import Signup from './components/Signup';
import Navbar from './components/Navbar';
import RedirectIfAuth from './components/RedirectIfAuth';
import {Routes, Route, Navigate} from "react-router-dom";
function App() {

  return (
    <div className='app'> 
    <Navbar />
    <Routes>
      <Route element={<RedirectIfAuth />}>
        <Route path="/" element={<Navigate to="/window1" />}/>
        <Route path="/window1" element={<SyncedWindow1 />}/>
        <Route path="/window2" element={<SyncedWindow2 />}/>
        <Route path="/window3" element={<SyncedWindow3 />}/>
        <Route path="/login" element={<Login />}/>
        <Route path="/signup" element={<Signup />}/>
      </Route>
    </Routes>
    </div>
  )
}

export default App;
